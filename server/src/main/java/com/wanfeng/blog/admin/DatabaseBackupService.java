package com.wanfeng.blog.admin;

import com.wanfeng.blog.config.AppProperties;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/** H2 在线备份。数据库文件正在使用时不能直接复制，改用 H2 的在线 BACKUP TO。 */
@Service
public class DatabaseBackupService {

  private static final Logger log = LoggerFactory.getLogger(DatabaseBackupService.class);
  private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss");
  private static final int KEEP_DAYS = 30;

  private final JdbcTemplate jdbc;
  private final Path directory;

  public DatabaseBackupService(JdbcTemplate jdbc, AppProperties properties) {
    this.jdbc = jdbc;
    this.directory = properties.sitePath().resolve("server/backups/db").toAbsolutePath().normalize();
  }

  @Scheduled(cron = "${app.db-backup-cron:0 30 3 * * *}")
  public void scheduledBackup() {
    try {
      Map<String, Object> result = backup();
      log.info("数据库定时备份完成: {}", result.get("file"));
    } catch (Exception error) {
      log.error("数据库定时备份失败", error);
    }
  }

  public synchronized Map<String, Object> backup() {
    try {
      Files.createDirectories(directory);
      String stamp = STAMP.format(LocalDateTime.now());
      Path target = directory.resolve("blog-admin-" + stamp + ".zip");
      String sql = "BACKUP TO '" + target.toString().replace("'", "''") + "'";
      jdbc.execute(sql);
      cleanup();
      return Map.of(
          "ok", true,
          "file", target.toString(),
          "name", target.getFileName().toString(),
          "size", Files.size(target));
    } catch (IOException | RuntimeException error) {
      throw new IllegalStateException("数据库备份失败", error);
    }
  }

  private void cleanup() throws IOException {
    LocalDate cutoff = LocalDate.now().minusDays(KEEP_DAYS);
    try (Stream<Path> stream = Files.list(directory)) {
      stream.filter(Files::isRegularFile)
          .filter((path) -> path.getFileName().toString().endsWith(".zip"))
          .filter((path) -> {
            try {
              return Files.getLastModifiedTime(path).toInstant()
                  .atZone(java.time.ZoneId.systemDefault()).toLocalDate().isBefore(cutoff);
            } catch (IOException error) {
              return false;
            }
          })
          .forEach((path) -> {
            try {
              Files.deleteIfExists(path);
            } catch (IOException ignored) {
              // 下次清理
            }
          });
    }
  }

  public List<Map<String, Object>> list() {
    List<Map<String, Object>> result = new ArrayList<>();
    if (!Files.isDirectory(directory)) return result;
    try (Stream<Path> stream = Files.list(directory)) {
      stream.filter(Files::isRegularFile)
          .filter((path) -> path.getFileName().toString().endsWith(".zip"))
          .sorted(Comparator.comparingLong(DatabaseBackupService::modified).reversed())
          .limit(20)
          .forEach((path) -> {
            try {
              result.add(Map.of(
                  "name", path.getFileName().toString(),
                  "size", Files.size(path),
                  "modifiedAt", java.time.Instant.ofEpochMilli(modified(path)).toString()));
            } catch (IOException error) {
              // 忽略删除中的文件
            }
          });
    } catch (IOException error) {
      log.warn("读取数据库备份列表失败: {}", error.getMessage());
    }
    return result;
  }

  private static long modified(Path path) {
    try {
      return Files.getLastModifiedTime(path).toMillis();
    } catch (IOException error) {
      return 0L;
    }
  }
}
