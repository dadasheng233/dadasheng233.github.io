package com.wanfeng.blog.admin;

import com.wanfeng.blog.common.ApiException;
import com.wanfeng.blog.config.AppProperties;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/** 后台写作时上传正文图片，保存到 theme/assets/img/uploads，并同步一份到 public。 */
@RestController
@RequestMapping("/api/admin/uploads")
public class UploadController {

  private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("yyyyMMdd");
  private static final long MAX_BYTES = 12L * 1024 * 1024;

  private final AppProperties properties;

  public UploadController(AppProperties properties) {
    this.properties = properties;
  }

  @PostMapping
  public Map<String, Object> upload(@RequestParam("file") MultipartFile file) {
    if (file == null || file.isEmpty()) {
      throw ApiException.badRequest("没有收到图片");
    }
    if (file.getSize() > MAX_BYTES) {
      throw ApiException.badRequest("图片不能超过 12MB");
    }
    String type = file.getContentType() == null ? "" : file.getContentType().toLowerCase(Locale.ROOT);
    String ext = switch (type) {
      case "image/png" -> ".png";
      case "image/jpeg", "image/jpg" -> ".jpg";
      case "image/gif" -> ".gif";
      case "image/webp" -> ".webp";
      default -> throw ApiException.badRequest("只支持 PNG / JPG / GIF / WebP 图片");
    };

    String name = LocalDate.now().format(DAY) + "-" + UUID.randomUUID().toString().replace("-", "").substring(0, 10) + ext;
    Path themeDir = properties.sitePath().resolve("theme/assets/img/uploads");
    Path publicDir = properties.sitePath().resolve("public/assets/img/uploads");
    try {
      Files.createDirectories(themeDir);
      Path target = themeDir.resolve(name);
      file.transferTo(target.toFile());
      // 先同步到 public，没重新构建也能在编辑器预览里看到
      if (Files.isDirectory(properties.sitePath().resolve("public"))) {
        Files.createDirectories(publicDir);
        Files.copy(target, publicDir.resolve(name), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
      }
    } catch (IOException error) {
      throw new IllegalStateException("保存图片失败", error);
    }

    return Map.of(
        "url", "/assets/img/uploads/" + name,
        "name", name,
        "size", file.getSize(),
        "type", MediaType.parseMediaType(type).toString());
  }
}
