package com.wanfeng.blog.agent;

import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/agent")
public class AgentController {

  private final AgentIndexService indexService;

  public AgentController(AgentIndexService indexService) {
    this.indexService = indexService;
  }

  public record ChatRequest(String message, String image) {
  }

  @GetMapping("/status")
  public Map<String, Object> status() {
    return indexService.status();
  }

  @PostMapping("/chat")
  public AgentIndexService.ChatResponse chat(@RequestBody(required = false) ChatRequest request) {
    return indexService.ask(request == null ? "" : request.message(),
        request == null ? null : request.image());
  }
}
