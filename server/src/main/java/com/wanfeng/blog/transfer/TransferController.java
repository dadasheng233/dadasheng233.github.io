package com.wanfeng.blog.transfer;

import com.wanfeng.blog.common.ApiException;
import com.wanfeng.blog.config.AppProperties;
import jakarta.servlet.http.HttpSession;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.attribute.FileTime;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

/** 临时文件中转：密码上传/下载，不限制单文件大小，保留 7 天。 */
@RestController
@RequestMapping("/api/transfer")
public class TransferController {

  private static final long TTL_MILLIS = Duration.ofDays(7).toMillis();
  private static final int MAX_FILES = 200;

  private static final Set<String> EXCLUDED = Set.of(
      "public", ".git", ".idea", "node_modules", "transfers",
      "_backup", "_sync", ".known_hosts", ".npm-cache", ".domtest", ".domtest2", ".domtest3",
      "content/paper-boxes", "content/papers-text.json",
      "server/target", "server/.m2repo", "server/data", "theme/assets/papers", "theme/assets/audio");

  private final Path directory;
  private final String publicBase;
  private final AppProperties properties;

  @Value("${app.backup-password:6802857}")
  private String backupPassword;

  @Value("${app.transfer-passwords:cjs,pmh}")
  private String transferPasswords;

  public TransferController(AppProperties properties) {
    this.properties = properties;
    this.directory = properties.sitePath().resolve("transfers").toAbsolutePath().normalize();
    this.publicBase = "/api/transfer/files/";
  }

  @PostMapping("/upload")
  public FileInfo upload(@RequestParam("file") MultipartFile file, HttpSession session) {
    requireUnlocked(session);
    if (file == null || file.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "没有收到文件");
    }
    cleanup();
    String original = file.getOriginalFilename();
    if (original == null || original.isBlank()) original = "file";
    original = Path.of(original).getFileName().toString();
    original = original.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
    if (original.isEmpty()) original = "file";
    if (original.length() > 120) {
      String suffix = "";
      int dot = original.lastIndexOf('.');
      if (dot >= 0 && original.length() - dot <= 12) suffix = original.substring(dot);
      original = original.substring(0, Math.max(1, 120 - suffix.length())) + suffix;
    }

    String id = UUID.randomUUID().toString();
    Path target = directory.resolve(id + "__" + original);
    try {
      Files.createDirectories(directory);
      try (var input = file.getInputStream()) {
        Files.copy(input, target, StandardCopyOption.REPLACE_EXISTING);
      }
      return info(target);
    } catch (IOException error) {
      throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "保存文件失败", error);
    }
  }

  @GetMapping("/files")
  public Map<String, Object> files() {
    cleanup();
    List<FileInfo> items = new ArrayList<>();
    if (Files.isDirectory(directory)) {
      try (Stream<Path> stream = Files.list(directory)) {
        stream.filter(Files::isRegularFile)
            .filter((path) -> {
              String name = path.getFileName().toString();
              return name.contains("__") && !name.endsWith(".tmp");
            })
            .sorted(Comparator.comparingLong(this::lastModified).reversed())
            .limit(MAX_FILES)
            .forEach((path) -> {
              try {
                items.add(info(path));
              } catch (Exception ignored) {
                // 删除中的文件忽略
              }
            });
      } catch (IOException error) {
        throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "读取文件列表失败", error);
      }
    }
    return Map.of(
        "items", items,
        "maxSize", -1,
        "ttlDays", 7,
        "count", items.size());
  }

  @GetMapping("/files/{id}")
  public ResponseEntity<Resource> download(@PathVariable String id, HttpSession session) {
    requireUnlocked(session);
    Path file = find(id);
    try {
      long size = Files.size(file);
      String name = originalName(file);
      String encoded = URLEncoder.encode(name, StandardCharsets.UTF_8).replace("+", "%20");
      ContentDisposition disposition = ContentDisposition.attachment()
          .filename(name, StandardCharsets.UTF_8)
          .build();
      return ResponseEntity.ok()
          .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
          .header("X-Transfer-Filename", encoded)
          .contentType(MediaType.APPLICATION_OCTET_STREAM)
          .contentLength(size)
          .body(new FileSystemResource(file));
    } catch (IOException error) {
      throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "读取文件失败", error);
    }
  }

  @GetMapping("/preview/{id}")
  public ResponseEntity<Resource> preview(@PathVariable String id, HttpSession session) {
    requireUnlocked(session);
    Path file = find(id);
    try {
      String name = originalName(file);
      String imageType = imageType(name);
      if (imageType == null) {
        throw new ResponseStatusException(HttpStatus.NOT_FOUND, "不是图片");
      }
      return ResponseEntity.ok()
          .header(HttpHeaders.CONTENT_DISPOSITION,
              ContentDisposition.inline().filename(name, StandardCharsets.UTF_8).build().toString())
          .contentType(MediaType.parseMediaType(imageType))
          .contentLength(Files.size(file))
          .body(new FileSystemResource(file));
    } catch (IOException error) {
      throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "读取图片失败", error);
    }
  }

  private String imageType(String name) {
    String lower = name.toLowerCase();
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".gif")) return "image/gif";
    if (lower.endsWith(".webp")) return "image/webp";
    return null;
  }

  @DeleteMapping("/files/{id}")
  public Map<String, Object> delete(@PathVariable String id, HttpSession session) {
    requireUnlocked(session);
    Path file = find(id);
    try {
      Files.deleteIfExists(file);
      return Map.of("ok", true);
    } catch (IOException error) {
      throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "删除文件失败", error);
    }
  }

  private Path find(String id) {
    if (id == null || !id.matches("[0-9a-fA-F-]{36}")) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "文件 ID 不合法");
    }
    if (!Files.isDirectory(directory)) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "文件不存在");
    }
    try (Stream<Path> stream = Files.list(directory)) {
      return stream.filter(Files::isRegularFile)
          .filter((path) -> path.getFileName().toString().startsWith(id + "__"))
          .findFirst()
          .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "文件不存在"));
    } catch (IOException error) {
      throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "读取文件失败", error);
    }
  }

  private FileInfo info(Path path) throws IOException {
    String name = path.getFileName().toString();
    int split = name.indexOf("__");
    String id = split > 0 ? name.substring(0, split) : name;
    String original = split > 0 ? name.substring(split + 2) : name;
    return new FileInfo(
        id,
        original,
        Files.size(path),
        Instant.ofEpochMilli(lastModified(path)).toString(),
        publicBase + id);
  }

  private String originalName(Path path) {
    String name = path.getFileName().toString();
    int split = name.indexOf("__");
    return split > 0 ? name.substring(split + 2) : name;
  }

  private long lastModified(Path path) {
    try {
      FileTime time = Files.getLastModifiedTime(path);
      return time.toMillis();
    } catch (IOException error) {
      return 0L;
    }
  }

  private void cleanup() {
    if (!Files.isDirectory(directory)) return;
    long cutoff = System.currentTimeMillis() - TTL_MILLIS;
    try (Stream<Path> stream = Files.list(directory)) {
      stream.filter(Files::isRegularFile)
          .filter((path) -> lastModified(path) < cutoff)
          .forEach((path) -> {
            try {
              Files.deleteIfExists(path);
            } catch (IOException ignored) {
              // 下次再清
            }
          });
    } catch (IOException ignored) {
      // 清理失败不影响主流程
    }
  }

  public record FileInfo(String id, String name, long size, String uploadedAt, String downloadUrl) {
  }

  public record CodeRequest(String password) {
  }

  public record TransferPassword(String password) {
  }

  @PostMapping("/unlock")
  public Map<String, Object> unlock(@RequestBody(required = false) TransferPassword request,
      HttpSession session) {
    String supplied = request == null ? null : request.password();
    if (!validTransferPassword(supplied)) {
      throw ApiException.forbidden("密码错误");
    }
    session.setAttribute("transferUnlocked", true);
    session.setMaxInactiveInterval(12 * 3600);
    return Map.of("ok", true);
  }

  private boolean validTransferPassword(String supplied) {
    if (supplied == null) return false;
    for (String candidate : transferPasswords.split(",")) {
      if (MessageDigest.isEqual(
          supplied.trim().getBytes(StandardCharsets.UTF_8),
          candidate.trim().getBytes(StandardCharsets.UTF_8))) {
        return true;
      }
    }
    return false;
  }

  private void requireUnlocked(HttpSession session) {
    if (session == null || !Boolean.TRUE.equals(session.getAttribute("transferUnlocked"))) {
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "请先输入网盘密码");
    }
  }

  @PostMapping("/code")
  public ResponseEntity<Resource> code(@RequestBody(required = false) CodeRequest request) {
    String supplied = request == null ? null : request.password();
    if (supplied == null || !MessageDigest.isEqual(
        supplied.getBytes(StandardCharsets.UTF_8),
        backupPassword.getBytes(StandardCharsets.UTF_8))) {
      throw ApiException.forbidden("密码错误");
    }
    try {
      byte[] data = codeArchive();
      ContentDisposition disposition = ContentDisposition.attachment()
          .filename("wanfeng-blog-code.zip", StandardCharsets.UTF_8)
          .build();
      return ResponseEntity.ok()
          .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
          .contentType(MediaType.APPLICATION_OCTET_STREAM)
          .contentLength(data.length)
          .body(new ByteArrayResource(data));
    } catch (IOException error) {
      throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "打包源码失败", error);
    }
  }

  private byte[] codeArchive() throws IOException {
    Path root = properties.sitePath().toAbsolutePath().normalize();
    ByteArrayOutputStream buffer = new ByteArrayOutputStream();
    try (ZipOutputStream zip = new ZipOutputStream(buffer, StandardCharsets.UTF_8)) {
      Files.walkFileTree(root, new SimpleFileVisitor<>() {
        @Override
        public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) {
          String relative = relative(root, dir);
          if (!relative.isEmpty() && isExcluded(relative)) {
            return FileVisitResult.SKIP_SUBTREE;
          }
          return FileVisitResult.CONTINUE;
        }

        @Override
        public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException {
          String relative = relative(root, file);
          if (isExcluded(relative)) return FileVisitResult.CONTINUE;
          zip.putNextEntry(new ZipEntry(relative));
          Files.copy(file, zip);
          zip.closeEntry();
          return FileVisitResult.CONTINUE;
        }
      });
    }
    return buffer.toByteArray();
  }

  private String relative(Path root, Path path) {
    return root.relativize(path).toString().replace('\\', '/');
  }

  private boolean isExcluded(String relative) {
    for (String prefix : EXCLUDED) {
      if (relative.equals(prefix) || relative.startsWith(prefix + "/")) return true;
    }
    return false;
  }
}
