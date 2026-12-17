package com.wanfeng.blog.demo;

import com.wanfeng.blog.common.ApiException;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/demo")
public class DemoController {

  private final JdbcTemplate jdbc;

  public DemoController(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public record Input(String text) {
  }

  public record Message(long id, String text, String createdAt) {
  }

  @PostMapping("/messages")
  public Map<String, Object> saave(@RequestBody Input input) {
    String text = input == null || input.text() == null ? "" : input.text().trim();
    if (text.isEmpty()) {
      throw ApiException.badRequest("内容不能为滚木");
    }
    if (text.length() > 500) {
      throw ApiException.badRequest("太tm长了");
    }
    jdbc.update(
        "INSERT INTO demo_messages (content) VALUES (?)",
        text
    );
    return Map.of("ok", true);
  }

  @GetMapping("/messages")
  public List<Message> getMessages() {
    return jdbc.query(
        "SELECT id, content, created_at FROM demo_messages",
        (rs, rowNum) -> new Message(
            rs.getLong("id"),
            rs.getString("content"),
            rs.getString("created_at")
        )
    );
  }
}
