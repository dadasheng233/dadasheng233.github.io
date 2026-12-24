package com.wanfeng.blog.agent;

import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/agent")
public class AgentController {

  private final AgentIndexService indexService;
  private final Map<String, Deque<Long>> requests = new ConcurrentHashMap<>();

  public AgentController(AgentIndexService indexService) {
    this.indexService = indexService;
  }

  private boolean allowed(String ip) {
    long now = System.currentTimeMillis();
    Deque<Long> window = requests.computeIfAbsent(ip == null ? "unknown" : ip,
        (key) -> new ArrayDeque<>());
    synchronized (window) {
      while (!window.isEmpty() && now - window.peekFirst() >= 60_000) {
        window.pollFirst();
      }
      if (window.size() >= 30) return false;
      window.addLast(now);
      return true;
    }
  }

  public record ChatRequest(String message, String image, Boolean direct,
                            List<AgentIndexService.HistoryMessage> history) {
  }

  @GetMapping("/status")
  public Map<String, Object> status() {
    return indexService.status();
  }

  @PostMapping("/chat")
  public AgentIndexService.ChatResponse chat(@RequestBody(required = false) ChatRequest request,
      HttpServletRequest httpRequest) {
    if (!allowed(httpRequest.getRemoteAddr())) {
      return new AgentIndexService.ChatResponse("请求太频繁，请一分钟后再试。", "rate-limit", List.of());
    }
    if (request != null && Boolean.TRUE.equals(request.direct())) {
      return indexService.directChat(request.message(), request.image(), request.history());
    }
    return indexService.ask(request == null ? "" : request.message(),
        request == null ? null : request.image());
  }
}
