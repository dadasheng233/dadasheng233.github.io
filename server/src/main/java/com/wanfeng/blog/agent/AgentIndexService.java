package com.wanfeng.blog.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.wanfeng.blog.common.ApiException;
import com.wanfeng.blog.config.AppProperties;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/** 博客第一版 RAG：本地切块 + 关键词/二元组检索，可选调用 OpenAI 兼容 LLM。 */
@Service
public class AgentIndexService {

  private static final Logger log = LoggerFactory.getLogger(AgentIndexService.class);
  private static final Pattern TOKEN = Pattern.compile("[A-Za-z0-9]+|[\\u4e00-\\u9fff]+");
  private static final int CHUNK_SIZE = 520;
  private static final int CHUNK_OVERLAP = 80;
  private static final int TOP_K = 5;
  private final AppProperties properties;
  private final ObjectMapper objectMapper;

  @Value("${app.agent.llm-base-url:}")
  private String llmBaseUrl;

  @Value("${app.agent.llm-api-key:}")
  private String llmApiKey;

  @Value("${app.agent.llm-model:deepseek-chat}")
  private String llmModel;

  @Value("${app.agent.llm-vision-model:}")
  private String llmVisionModel;

  private final List<Chunk> chunks = new ArrayList<>();
  private final Map<String, Integer> documentFrequency = new HashMap<>();
  private volatile boolean loaded;

  public AgentIndexService(AppProperties properties, ObjectMapper objectMapper) {
    this.properties = properties;
    this.objectMapper = objectMapper;
  }

  public record Citation(String title, String url, String type, Integer page, String snippet) {
  }

  public record ChatResponse(String answer, String mode, List<Citation> citations) {
  }

  public record HistoryMessage(String role, String content, String image) {
  }

  private record Chunk(String title, String url, String type, Integer page, String text,
                       Map<String, Integer> terms, int length) {
  }

  public ChatResponse ask(String message) {
    return ask(message, null);
  }

  public ChatResponse ask(String message, String image) {
    String question = message == null ? "" : message.trim();
    boolean textProvided = !question.isEmpty();
    String imageData = normalizeImage(image);
    boolean hasImage = imageData != null;
    if (question.isEmpty() && !hasImage) {
      return new ChatResponse("先输入你想问的内容，或者上传一张题目图片。", "extract", List.of());
    }
    if (question.length() > 800) {
      question = question.substring(0, 800);
    }
    if (question.isEmpty()) {
      question = "请解答图片中的题目。";
    }
    ensureLoaded();
    List<ScoredChunk> matches = textProvided ? search(question) : List.of();
    List<Citation> citations = matches.stream()
        .map(this::citation)
        .toList();
    if (hasImage && !llmConfigured()) {
      return new ChatResponse(
          "当前没有配置视觉大模型，图片识别暂时不可用。请在服务器配置 AGENT_LLM_API_KEY、AGENT_LLM_BASE_URL 和视觉模型后再试。",
          "extract", List.of());
    }
    if (matches.isEmpty() && !hasImage) {
      return new ChatResponse("博客知识库里暂时没有找到直接相关的内容。可以换一个关键词再问。", "extract", List.of());
    }
    String llmAnswer = callLlm(question, matches, imageData, false, List.of());
    if (llmAnswer != null && !llmAnswer.isBlank()) {
      return new ChatResponse(llmAnswer, "llm", citations);
    }
    if (hasImage) {
      return new ChatResponse("视觉模型暂时不可用，未能识别这张图片。", "extract", citations);
    }
    StringBuilder answer = new StringBuilder("我在博客知识库里找到这些相关内容：\n\n");
    for (int i = 0; i < matches.size(); i++) {
      ScoredChunk match = matches.get(i);
      answer.append("【").append(i + 1).append("】")
          .append(match.chunk.title)
          .append("：")
          .append(snippet(match.chunk.text, 180))
          .append("\n");
    }
    return new ChatResponse(answer.toString().trim(), "extract", citations);
  }

  private boolean llmConfigured() {
    return llmApiKey != null && !llmApiKey.isBlank()
        && llmBaseUrl != null && !llmBaseUrl.isBlank();
  }

  private String normalizeImage(String image) {
    if (image == null || image.isBlank()) return null;
    String value = image.trim();
    if (value.length() > 8_000_000) {
      throw ApiException.badRequest("图片太大，请压缩到 5MB 以内");
    }
    if (!value.matches("(?s)^data:image/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\\r\\n]+$")) {
      throw ApiException.badRequest("只支持 PNG、JPEG、WebP、GIF 图片");
    }
    return value;
  }

  public Map<String, Object> status() {
    ensureLoaded();
    Map<String, Object> result = new HashMap<>();
    result.put("chunks", chunks.size());
    result.put("llmConfigured", llmConfigured());
    result.put("visionModel", llmVisionModel == null || llmVisionModel.isBlank()
        ? llmModel : llmVisionModel);
    result.put("mode", llmConfigured() ? "llm" : "local-extract");
    result.put("sources", "posts + papers + words + software-designer + afternoon-lab");
    return result;
  }

  private void ensureLoaded() {
    if (loaded) return;
    synchronized (this) {
      if (loaded) return;
      build();
      Map<String, Integer> df = new HashMap<>();
      for (Chunk chunk : chunks) {
        for (String term : new HashSet<>(chunk.terms.keySet())) {
          df.merge(term, 1, Integer::sum);
        }
      }
      documentFrequency.clear();
      documentFrequency.putAll(df);
      loaded = true;
      log.info("Agent 索引加载完成: {} chunks", chunks.size());
    }
  }

  private List<ScoredChunk> search(String query) {
    List<String> queryTokens = tokenize(query);
    if (queryTokens.isEmpty()) return List.of();
    List<ScoredChunk> scored = new ArrayList<>();
    String rawQuery = query.toLowerCase(Locale.ROOT);
    int total = Math.max(1, chunks.size());
    for (Chunk chunk : chunks) {
      double score = 0;
      for (String token : new LinkedHashSet<>(queryTokens)) {
        int tf = chunk.terms.getOrDefault(token, 0);
        if (tf == 0) continue;
        int df = documentFrequency.getOrDefault(token, 0);
        double idf = Math.log((total + 1.0) / (df + 1.0)) + 1.0;
        score += idf * (tf / (tf + 1.5));
        if (chunk.title.toLowerCase(Locale.ROOT).contains(token)) score += 0.6;
      }
      if (chunk.text.toLowerCase(Locale.ROOT).contains(rawQuery)
          || chunk.title.toLowerCase(Locale.ROOT).contains(rawQuery)) score += 4;
      if (score > 0) scored.add(new ScoredChunk(chunk, score));
    }
    scored.sort(Comparator.comparingDouble(ScoredChunk::score).reversed());
    return scored.stream().limit(TOP_K).toList();
  }

  public ChatResponse directChat(String message, String image) {
    return directChat(message, image, List.of());
  }

  public ChatResponse directChat(String message, String image, List<HistoryMessage> history) {
    String question = message == null ? "" : message.trim();
    String imageData = normalizeImage(image);
    if (question.isEmpty() && imageData == null) {
      return new ChatResponse("请输入题目，或者上传一张题目图片。", "extract", List.of());
    }
    if (question.length() > 2000) {
      question = question.substring(0, 2000);
    }
    if (question.isEmpty()) {
      question = "请解答图片中的题目。";
    }
    if (!llmConfigured()) {
      return new ChatResponse("服务器还没有配置模型 API。", "extract", List.of());
    }
    String answer = callLlm(question, List.of(), imageData, true, history);
    if (answer == null || answer.isBlank()) {
      return new ChatResponse("模型暂时不可用，请稍后再试。", "extract", List.of());
    }
    return new ChatResponse(answer, "llm", List.of());
  }

  private String callLlm(String question, List<ScoredChunk> matches, String image,
                         boolean direct, List<HistoryMessage> history) {
    if (!llmConfigured()) {
      return null;
    }
    try {
      StringBuilder context = new StringBuilder();
      for (int i = 0; i < matches.size(); i++) {
        Chunk chunk = matches.get(i).chunk;
        context.append("[").append(i + 1).append("] ")
            .append(chunk.title).append(" (")
            .append(chunk.url).append(")\n")
            .append(chunk.text).append("\n\n");
      }
      String system;
      String userText;
      if (direct) {
        system = "你是“晚风小筑”的解题助手，任务是解答用户发来的题目，不是通用闲聊，也不是图片说明工具。"
            + "用户发送图片时，把图片当成一道题目：先读取题干，然后直接解答；"
            + "不要输出“这是一张图片”“图片内容如下”之类的描述。"
            + "回答要精简：先给最终答案；选择题给答案字母和 1-3 句必要解析；"
            + "代码题给完整可复制的关键代码，放在代码块里；计算或证明题只写必要步骤和结果，不要堆公式；"
            + "结合对话历史理解上下文；用户只发“代码”“继续”等短指令时，默认指上一题，不要要求用户重复题目。"
            + "图片看不清或题目信息缺失时，说明缺失部分，不要编造；能确定的部分先给答案并标明假设。"
            + "用户明确要求详细时才展开。";
        userText = question;
      } else {
        system = "你是“晚风小筑”的学习知识库助手。只根据提供的资料回答；"
            + "资料不足就明确说找不到；回答末尾用 [1][2] 标注引用；不要编造。"
            + (image == null ? "" : "用户上传了图片：先准确识别图片中的题目、文字、表格或图形，"
            + "再结合资料解答；看不清的部分要明确说明。");
        userText = "资料：\n" + context + "\n问题：" + question;
      }
      String model = image != null && llmVisionModel != null && !llmVisionModel.isBlank()
          ? llmVisionModel : llmModel;
      Map<String, Object> userMessage = new HashMap<>();
      userMessage.put("role", "user");
      if (image == null) {
        userMessage.put("content", userText);
      } else {
        List<Map<String, Object>> content = new ArrayList<>();
        content.add(Map.of("type", "text", "text", userText));
        content.add(Map.of("type", "image_url", "image_url", Map.of("url", image)));
        userMessage.put("content", content);
      }
      Map<String, Object> body = new HashMap<>();
      body.put("model", model);
      body.put("temperature", 0.2);
      body.put("enable_thinking", false);
      List<Map<String, Object>> messages = new ArrayList<>();
      messages.add(Map.of("role", "system", "content", system));
      if (history != null && !history.isEmpty()) {
        List<HistoryMessage> recent = history.size() > 10
            ? history.subList(history.size() - 10, history.size()) : history;
        for (HistoryMessage item : recent) {
          if (item == null || item.content() == null) continue;
          String role = "assistant".equals(item.role()) ? "assistant" : "user";
          String content = item.content().trim();
          if (content.isEmpty()) continue;
          if (content.length() > 4000) content = content.substring(0, 4000);
          Map<String, Object> historical = new HashMap<>();
          historical.put("role", role);
          String historicalImage = null;
          if ("user".equals(role) && item.image() != null && !item.image().isBlank()) {
            try {
              historicalImage = normalizeImage(item.image());
            } catch (RuntimeException ignored) {
              historicalImage = null;
            }
          }
          if (historicalImage == null) {
            historical.put("content", content);
          } else {
            List<Map<String, Object>> contentParts = new ArrayList<>();
            contentParts.add(Map.of("type", "text", "text", content));
            contentParts.add(Map.of("type", "image_url", "image_url", Map.of("url", historicalImage)));
            historical.put("content", contentParts);
          }
          messages.add(historical);
        }
      }
      messages.add(userMessage);
      body.put("messages", messages);
      String endpoint = llmBaseUrl.trim();
      if (endpoint.endsWith("/")) endpoint = endpoint.substring(0, endpoint.length() - 1);
      if (!endpoint.endsWith("/chat/completions")) endpoint += "/chat/completions";
      HttpRequest request = HttpRequest.newBuilder(URI.create(endpoint))
          .timeout(Duration.ofSeconds(45))
          .header("Authorization", "Bearer " + llmApiKey)
          .header("Content-Type", "application/json")
          .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(body), StandardCharsets.UTF_8))
          .build();
      HttpResponse<String> response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
      if (response.statusCode() < 200 || response.statusCode() >= 300) {
        log.warn("Agent LLM 请求失败: HTTP {}", response.statusCode());
        return null;
      }
      JsonNode root = objectMapper.readTree(response.body());
      return root.path("choices").path(0).path("message").path("content").asText("");
    } catch (Exception error) {
      log.warn("Agent LLM 请求失败: {}", error.getMessage());
      return null;
    }
  }

  private Citation citation(ScoredChunk match) {
    return new Citation(match.chunk.title, match.chunk.url, match.chunk.type,
        match.chunk.page, snippet(match.chunk.text, 160));
  }

  private record ScoredChunk(Chunk chunk, double score) {
  }

  private static String snippet(String text, int max) {
    String clean = text.replaceAll("\\s+", " ").trim();
    return clean.length() <= max ? clean : clean.substring(0, max) + "…";
  }

  private static List<String> tokenize(String text) {
    List<String> tokens = new ArrayList<>();
    Matcher matcher = TOKEN.matcher(text == null ? "" : text.toLowerCase(Locale.ROOT));
    while (matcher.find()) {
      String value = matcher.group();
      if (value.matches("[a-z0-9]+")) {
        if (value.length() >= 2) tokens.add(value);
      } else {
        if (value.length() == 1) {
          tokens.add(value);
        } else {
          for (int i = 0; i + 1 < value.length(); i++) {
            tokens.add(value.substring(i, i + 2));
          }
        }
      }
    }
    return tokens;
  }

  private void build() {
    chunks.clear();
    Path content = properties.contentPath();
    readPosts(content);
    readPapers(content);
    readWords(content);
    readQuestions(content, "ocr/se-2009-set.json", "软件设计师 2009 上半年上午", "/practice.html", "question");
    readLab(content);
  }

  private void readPosts(Path content) {
    Path posts = content.resolve("posts");
    if (!Files.isDirectory(posts)) return;
    try (Stream<Path> stream = Files.list(posts)) {
      stream.filter((path) -> path.getFileName().toString().endsWith(".html"))
          .forEach((path) -> {
            try {
              String html = Files.readString(path, StandardCharsets.UTF_8);
              String title = firstMatch(html, "(?is)<h1[^>]*>(.*?)</h1>");
              if (title.isBlank()) title = path.getFileName().toString();
              String text = stripHtml(html);
              addTextChunks(title, "/posts/" + path.getFileName(), "post", text, null);
            } catch (IOException error) {
              log.debug("读取文章失败 {}", path);
            }
          });
    } catch (IOException error) {
      log.debug("读取文章目录失败");
    }
  }

  private void readPapers(Path content) {
    JsonNode root = readJson(content.resolve("papers-text.json"));
    if (root == null) return;
    for (JsonNode paper : root.path("papers")) {
      String text = paper.path("text").asText("");
      if (text.isBlank()) continue;
      String title = paper.path("label").asText(paper.path("id").asText("真题"));
      String url = "/papers.html";
      JsonNode pages = paper.path("pages");
      int start = 0;
      while (start < text.length()) {
        int end = Math.min(text.length(), start + CHUNK_SIZE);
        int page = 1;
        for (int i = 0; i < pages.size(); i++) {
          if (start >= pages.get(i).asInt()) page = i + 1;
        }
        addChunk(title, url, "paper", page, text.substring(start, end));
        if (end == text.length()) break;
        start += CHUNK_SIZE - CHUNK_OVERLAP;
      }
    }
  }

  private void readWords(Path content) {
    JsonNode root = readJson(content.resolve("words.json"));
    if (root == null || !root.isArray()) return;
    for (JsonNode word : root) {
      String value = word.path("word").asText("");
      String meaning = word.path("meaning").asText("");
      if (value.isBlank() || meaning.isBlank()) continue;
      addChunk(value, "/words.html", "word", null, value + "：" + meaning);
    }
  }

  private void readQuestions(Path content, String relative, String title, String url, String type) {
    JsonNode root = readJson(content.resolve(relative));
    if (root == null) return;
    for (JsonNode question : root.path("questions")) {
      StringBuilder text = new StringBuilder();
      if (!question.path("stem").asText("").isBlank()) {
        text.append(question.path("stem").asText()).append('\n');
      }
      for (JsonNode option : question.path("options")) {
        text.append(option.path("key").asText()).append(". ")
            .append(option.path("text").asText()).append('\n');
      }
      if (!question.path("answer").asText("").isBlank()) {
        text.append("答案：").append(question.path("answer").asText()).append('\n');
      }
      if (!question.path("analysis").asText("").isBlank()) {
        text.append("解析：").append(question.path("analysis").asText());
      }
      if (text.length() > 0) addTextChunks(title, url, type, text.toString(), null);
    }
  }

  private void readLab(Path content) {
    JsonNode root = readJson(content.resolve("lab/2009-2.json"));
    if (root == null) return;
    String title = root.path("title").asText("软考下午题实验室");
    for (JsonNode question : root.path("questions")) {
      StringBuilder text = new StringBuilder();
      text.append(question.path("title").asText()).append('\n')
          .append(question.path("prompt").asText()).append('\n');
      for (JsonNode part : question.path("parts")) {
        text.append(part.path("label").asText()).append("：")
            .append(part.path("prompt").asText()).append('\n');
        if (!part.path("answer").asText("").isBlank()) {
          text.append("参考答案：").append(part.path("answer").asText()).append('\n');
        }
      }
      addTextChunks(title + " · " + question.path("title").asText(), "/lab.html", "lab",
          text.toString(), null);
    }
  }

  private void addTextChunks(String title, String url, String type, String text, Integer page) {
    if (text == null || text.isBlank()) return;
    String clean = text.replaceAll("\\s+", " ").trim();
    int start = 0;
    while (start < clean.length()) {
      int end = Math.min(clean.length(), start + CHUNK_SIZE);
      addChunk(title, url, type, page, clean.substring(start, end));
      if (end == clean.length()) break;
      start += CHUNK_SIZE - CHUNK_OVERLAP;
    }
  }

  private void addChunk(String title, String url, String type, Integer page, String text) {
    // 标题也参与索引，并重复一次，让“年份/科目/题型”这样的来源词有更高权重。
    List<String> tokens = tokenize(title + " " + title + " " + text);
    Map<String, Integer> terms = new HashMap<>();
    for (String token : tokens) terms.merge(token, 1, Integer::sum);
    chunks.add(new Chunk(title, url, type, page, text, terms, tokens.size()));
  }

  private JsonNode readJson(Path path) {
    if (!Files.isRegularFile(path)) return null;
    try {
      return objectMapper.readTree(Files.readString(path, StandardCharsets.UTF_8));
    } catch (IOException error) {
      log.warn("读取知识源失败 {}: {}", path.getFileName(), error.getMessage());
      return null;
    }
  }

  private String stripHtml(String html) {
    return html.replaceAll("(?is)<script.*?</script>", " ")
        .replaceAll("(?is)<style.*?</style>", " ")
        .replaceAll("(?s)<[^>]+>", " ")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replaceAll("\\s+", " ")
        .trim();
  }

  private String firstMatch(String text, String regex) {
    Matcher matcher = Pattern.compile(regex).matcher(text);
    return matcher.find() ? stripHtml(matcher.group(1)) : "";
  }
}
