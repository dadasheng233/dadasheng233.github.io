package com.wanfeng.blog.comment;

import com.wanfeng.blog.common.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 文章匿名评论：只保存昵称和正文，不保存邮箱，不要求登录。 */
@RestController
@RequestMapping("/api/comments")
public class CommentController {

  private final JdbcTemplate jdbc;
  private final Map<String, Long> lastPost = new ConcurrentHashMap<>();

  public CommentController(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public record CommentInput(String name, String text) {
  }

  public record CommentView(long id, String name, String text, String createdAt) {
  }

  @GetMapping("/{slug}")
  public Map<String, Object> list(@PathVariable String slug) {
    String key = slug(slug);
    List<CommentView> items = jdbc.query(
        "SELECT id, author, body, created_at FROM comments WHERE slug = ? ORDER BY id DESC LIMIT 100",
        (rs, row) -> new CommentView(
            rs.getLong("id"),
            rs.getString("author"),
            rs.getString("body"),
            rs.getTimestamp("created_at").toInstant().toString()),
        key);
    return Map.of("items", items);
  }

  @PostMapping("/{slug}")
  public CommentView create(@PathVariable String slug, @RequestBody CommentInput input,
      HttpServletRequest request) {
    String key = slug(slug);
    String name = input == null || input.name() == null ? "" : input.name()
        .replaceAll("[\\p{Cntrl}]", " ").trim();
    if (name.isEmpty()) name = "匿名";
    if (name.length() > 24) name = name.substring(0, 24);
    String text = input == null || input.text() == null ? "" : input.text().trim();
    if (text.isEmpty()) {
      throw ApiException.badRequest("评论不能为空");
    }
    if (text.length() > 500) {
      throw ApiException.badRequest("评论不能超过 500 字");
    }

    String ip = request.getRemoteAddr();
    long now = System.currentTimeMillis();
    Long last = lastPost.put(ip, now);
    if (last != null && now - last < 3000) {
      throw ApiException.conflict("发得太快了，歇一下");
    }

    KeyHolder keyHolder = new GeneratedKeyHolder();
    final String author = name;
    final String body = text;
    jdbc.update((connection) -> {
      PreparedStatement ps = connection.prepareStatement(
          "INSERT INTO comments (slug, author, body) VALUES (?, ?, ?)",
          Statement.RETURN_GENERATED_KEYS);
      ps.setString(1, key);
      ps.setString(2, author);
      ps.setString(3, body);
      return ps;
    }, keyHolder);
    Number id = null;
    if (keyHolder.getKeys() != null) {
      Object value = keyHolder.getKeys().get("ID");
      if (value instanceof Number number) id = number;
    }
    if (id == null) id = keyHolder.getKey();
    if (id == null) {
      throw new IllegalStateException("保存评论失败");
    }
    return new CommentView(id.longValue(), name, text, Instant.now().toString());
  }

  private String slug(String value) {
    String slug = value == null ? "" : value.trim();
    if (!slug.matches("[A-Za-z0-9_-]{1,120}")) {
      throw ApiException.badRequest("文章地址不合法");
    }
    return slug;
  }
}
