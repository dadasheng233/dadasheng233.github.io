package com.wanfeng.blog.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** 静态站首页：把 / 交给 /index.html，避免资源解析器对根路径的处理差异。 */
@Controller
public class HomeController {

  @GetMapping("/")
  public String home() {
    return "forward:/index.html";
  }
}
