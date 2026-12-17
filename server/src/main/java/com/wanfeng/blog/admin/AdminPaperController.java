package com.wanfeng.blog.admin;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.wanfeng.blog.common.ApiException;
import com.wanfeng.blog.config.AppProperties;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/** 后台真题上传：保存 PDF，并更新 content/papers.json。 */
@RestController
@RequestMapping("/api/admin/papers")
public class AdminPaperController {

  private final AppProperties properties;
  private final ObjectMapper objectMapper;

  public AdminPaperController(AppProperties properties, ObjectMapper objectMapper) {
    this.properties = properties;
    this.objectMapper = objectMapper;
  }

  @GetMapping
  public List<Map<String, Object>> list() {
    return readPapers();
  }

  @PostMapping
  public Map<String, Object> upload(
      @RequestParam("paper") MultipartFile paper,
      @RequestParam(value = "answer", required = false) MultipartFile answer,
      @RequestParam int year,
      @RequestParam int month,
      @RequestParam int set,
      @RequestParam(required = false) String label) throws IOException {

    if (year < 2000 || year > 2100 || month < 1 || month > 12 || set < 1 || set > 99) {
      throw ApiException.badRequest("年份、月份或套数不正确");
    }
    if (paper == null || paper.isEmpty() || !isPdf(paper)) {
      throw ApiException.badRequest("请选择试卷 PDF");
    }
    if (answer != null && !answer.isEmpty() && !isPdf(answer)) {
      throw ApiException.badRequest("答案解析必须是 PDF");
    }

    String folder = String.format("%04d-%02d", year, month);
    Path directory = properties.sitePath().resolve("theme/assets/papers").resolve(folder);
    Files.createDirectories(directory);
    Path paperFile = directory.resolve("set" + set + "-paper.pdf");
    paper.transferTo(paperFile.toFile());

    Path answerFile = directory.resolve("set" + set + "-answer.pdf");
    if (answer != null && !answer.isEmpty()) {
      answer.transferTo(answerFile.toFile());
    } else {
      Files.deleteIfExists(answerFile);
    }

    String id = folder + "-" + set;
    String paperUrl = "/assets/papers/" + folder + "/set" + set + "-paper.pdf";
    String answerUrl = "/assets/papers/" + folder + "/set" + set + "-answer.pdf";

    Map<String, Object> entry = new LinkedHashMap<>();
    entry.put("id", id);
    entry.put("year", year);
    entry.put("month", month);
    entry.put("set", set);
    entry.put("label", label == null || label.isBlank()
        ? year + "年" + month + "月第" + set + "套"
        : label.trim());
    entry.put("paper", paperUrl);
    entry.put("paperSize", sizeLabel(Files.size(paperFile)));
    if (Files.isRegularFile(answerFile)) {
      entry.put("answer", answerUrl);
      entry.put("answerSize", sizeLabel(Files.size(answerFile)));
    }

    List<Map<String, Object>> papers = readPapers();
    papers.removeIf((item) -> id.equals(String.valueOf(item.get("id"))));
    papers.add(entry);
    papers.sort((a, b) -> {
      int result = Integer.compare(number(a.get("year")), number(b.get("year")));
      if (result == 0) result = Integer.compare(number(a.get("month")), number(b.get("month")));
      if (result == 0) result = Integer.compare(number(a.get("set")), number(b.get("set")));
      return result;
    });
    writePapers(papers);
    return entry;
  }

  private List<Map<String, Object>> readPapers() {
    Path file = properties.contentPath().resolve("papers.json");
    if (!Files.isRegularFile(file)) return new ArrayList<>();
    try {
      List<Map<String, Object>> result = objectMapper.readValue(
          Files.readString(file, StandardCharsets.UTF_8),
          new TypeReference<List<Map<String, Object>>>() { });
      return result == null ? new ArrayList<>() : result;
    } catch (IOException error) {
      throw new IllegalStateException("读取试卷目录失败", error);
    }
  }

  private void writePapers(List<Map<String, Object>> papers) throws IOException {
    Path file = properties.contentPath().resolve("papers.json");
    Path temp = file.resolveSibling("papers.json.tmp");
    Files.writeString(temp, objectMapper.writerWithDefaultPrettyPrinter().writeValueAsString(papers) + "\n",
        StandardCharsets.UTF_8);
    Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING);
  }

  private boolean isPdf(MultipartFile file) {
    String type = file.getContentType();
    String name = file.getOriginalFilename();
    return (type != null && type.equalsIgnoreCase("application/pdf"))
        || (name != null && name.toLowerCase().endsWith(".pdf"));
  }

  private int number(Object value) {
    return value instanceof Number number ? number.intValue() : 0;
  }

  private String sizeLabel(long bytes) {
    if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024.0)) + " KB";
    return String.format("%.1f MB", bytes / 1024.0 / 1024.0);
  }
}
