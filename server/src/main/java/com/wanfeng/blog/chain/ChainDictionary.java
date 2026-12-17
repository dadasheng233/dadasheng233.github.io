package com.wanfeng.blog.chain;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.wanfeng.blog.config.AppProperties;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** 读取 content/words.json，给接龙提供单词存在性和中文释义。 */
@Component
public class ChainDictionary {

  private static final Logger log = LoggerFactory.getLogger(ChainDictionary.class);

  private final Map<String, String> meanings = new LinkedHashMap<>();
  private final List<String> words = new ArrayList<>();

  public ChainDictionary(AppProperties properties, ObjectMapper objectMapper) {
    Path file = properties.contentPath().resolve("words.json");
    try {
      if (!Files.isRegularFile(file)) {
        log.warn("找不到词库文件: {}", file);
        return;
      }
      JsonNode root = objectMapper.readTree(Files.readString(file));
      if (root != null && root.isArray()) {
        for (JsonNode node : root) {
          String word = node.path("word").asText("").trim().toLowerCase();
          String meaning = node.path("meaning").asText("").trim();
          if (!word.matches("[a-z]+") || meanings.containsKey(word)) continue;
          meanings.put(word, meaning);
          words.add(word);
        }
      }
      log.info("接龙词库加载完成: {} 个词", meanings.size());
    } catch (Exception error) {
      log.warn("接龙词库加载失败: {}", error.getMessage());
    }
  }

  public String meaning(String word) {
    return word == null ? null : meanings.get(word.trim().toLowerCase());
  }

  public boolean contains(String word) {
    return meaning(word) != null;
  }

  public String randomStart() {
    if (words.isEmpty()) return "apple";
    for (int attempt = 0; attempt < 80; attempt++) {
      String candidate = words.get(ThreadLocalRandom.current().nextInt(words.size()));
      String last = candidate.substring(candidate.length() - 1);
      if (words.stream().anyMatch((word) -> word.startsWith(last))) {
        return candidate;
      }
    }
    return words.get(0);
  }
}
