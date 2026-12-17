package com.wanfeng.blog.chain;

import com.wanfeng.blog.common.ApiException;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 免登录单词接龙房间：邀请码加入，轮流出词，只校验最后一个字母。 */
@RestController
@RequestMapping("/api/chain")
public class ChainRoomController {

  private static final int MAX_PLAYERS = 8;
  private static final long ROOM_TTL = Duration.ofHours(2).toMillis();
  private static final SecureRandom RANDOM = new SecureRandom();
  private static final String CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  private final Map<String, Room> rooms = new ConcurrentHashMap<>();
  private final ChainDictionary dictionary;

  public ChainRoomController(ChainDictionary dictionary) {
    this.dictionary = dictionary;
  }

  public record CreateRequest(String name) {
  }

  public record JoinRequest(String name) {
  }

  public record MoveRequest(String playerId, String word) {
  }

  public record RestartRequest(String playerId) {
  }

  public record PlayerView(String id, String name, int score) {
  }

  public record MoveView(String player, String word, String meaning) {
  }

  public record RoomView(
      String code,
      List<MoveView> chain,
      List<PlayerView> players,
      String turnPlayerId,
      String turnName,
      String lastLetter,
      String hostId,
      long updatedAt) {
  }

  public record JoinResult(String playerId, RoomView room) {
  }

  @PostMapping("/rooms")
  public JoinResult create(@RequestBody(required = false) CreateRequest request) {
    cleanup();
    String code;
    do {
      code = randomCode();
    } while (rooms.containsKey(code));

    Room room = new Room(code, randomStartWord());
    Player host = new Player(UUID.randomUUID().toString(), playerName(request == null ? null : request.name(), 1));
    room.players.add(host);
    room.hostId = host.id;
    room.chain.add(new Move("系统", room.startWord, dictionary.meaning(room.startWord)));
    room.updated = System.currentTimeMillis();
    rooms.put(code, room);
    return new JoinResult(host.id, view(room));
  }

  @PostMapping("/rooms/{code}/join")
  public JoinResult join(@PathVariable String code, @RequestBody(required = false) JoinRequest request) {
    Room room = room(code);
    synchronized (room) {
      if (room.players.size() >= MAX_PLAYERS) {
        throw ApiException.conflict("房间人数已满");
      }
      Player player = new Player(UUID.randomUUID().toString(),
          playerName(request == null ? null : request.name(), room.players.size() + 1));
      room.players.add(player);
      room.updated = System.currentTimeMillis();
      return new JoinResult(player.id, view(room));
    }
  }

  @GetMapping("/lookup")
  public Map<String, Object> lookup(@RequestParam String word) {
    String key = word == null ? "" : word.trim().toLowerCase();
    String meaning = dictionary.meaning(key);
    return Map.of(
        "word", key,
        "exists", meaning != null,
        "meaning", meaning == null ? "" : meaning);
  }

  @GetMapping("/rooms/{code}")
  public RoomView get(@PathVariable String code) {
    Room room = room(code);
    synchronized (room) {
      return view(room);
    }
  }

  @PostMapping("/rooms/{code}/move")
  public RoomView move(@PathVariable String code, @RequestBody MoveRequest request) {
    Room room = room(code);
    synchronized (room) {
      int index = playerIndex(room, request.playerId());
      if (index < 0) {
        throw ApiException.forbidden("你不在这个房间里");
      }
      if (room.players.size() > 1 && room.turn != index) {
        throw ApiException.conflict("还没轮到你");
      }
      String word = request.word() == null ? "" : request.word().trim().toLowerCase();
      if (!word.matches("[a-z]{1,40}")) {
        throw ApiException.badRequest("只能输入英文字母");
      }
      String lastLetter = lastLetter(room);
      if (!word.startsWith(lastLetter)) {
        throw ApiException.badRequest("要以 " + lastLetter + " 开头");
      }
      String meaning = dictionary.meaning(word);
      if (meaning == null) {
        throw ApiException.badRequest("词库里没有这个词，先查一下意思");
      }
      Player player = room.players.get(index);
      room.chain.add(new Move(player.name, word, meaning));
      player.score += 1;
      room.turn = (index + 1) % room.players.size();
      room.updated = System.currentTimeMillis();
      return view(room);
    }
  }

  @PostMapping("/rooms/{code}/restart")
  public RoomView restart(@PathVariable String code, @RequestBody RestartRequest request) {
    Room room = room(code);
    synchronized (room) {
      if (!room.hostId.equals(request.playerId())) {
        throw ApiException.forbidden("只有房主能开新一局");
      }
      room.startWord = randomStartWord();
      room.chain.clear();
      room.chain.add(new Move("系统", room.startWord, dictionary.meaning(room.startWord)));
      room.players.forEach((player) -> player.score = 0);
      room.turn = 0;
      room.updated = System.currentTimeMillis();
      return view(room);
    }
  }

  private Room room(String code) {
    cleanup();
    if (code == null) throw ApiException.notFound("房间不存在");
    Room room = rooms.get(code.trim().toUpperCase());
    if (room == null) throw ApiException.notFound("房间不存在或已过期");
    return room;
  }

  private int playerIndex(Room room, String playerId) {
    if (playerId == null) return -1;
    for (int i = 0; i < room.players.size(); i++) {
      if (room.players.get(i).id.equals(playerId)) return i;
    }
    return -1;
  }

  private RoomView view(Room room) {
    List<PlayerView> players = new ArrayList<>();
    room.players.forEach((player) -> players.add(new PlayerView(player.id, player.name, player.score)));
    List<MoveView> chain = new ArrayList<>();
    room.chain.forEach((move) -> chain.add(new MoveView(move.player, move.word, move.meaning)));
    Player turn = room.players.isEmpty() ? null : room.players.get(room.turn % room.players.size());
    return new RoomView(
        room.code,
        chain,
        players,
        turn == null ? null : turn.id,
        turn == null ? null : turn.name,
        lastLetter(room),
        room.hostId,
        room.updated);
  }

  private String lastLetter(Room room) {
    if (room.chain.isEmpty()) return "";
    String word = room.chain.get(room.chain.size() - 1).word;
    return word.isEmpty() ? "" : word.substring(word.length() - 1);
  }

  private String playerName(String raw, int index) {
    String value = raw == null ? "" : raw.trim().replaceAll("\\s+", " ");
    if (value.isEmpty()) value = "玩家" + index;
    if (value.length() > 16) value = value.substring(0, 16);
    return value;
  }

  private String randomCode() {
    StringBuilder builder = new StringBuilder(6);
    for (int i = 0; i < 6; i++) {
      builder.append(CODE_CHARS.charAt(RANDOM.nextInt(CODE_CHARS.length())));
    }
    return builder.toString();
  }

  private String randomStartWord() {
    return dictionary.randomStart();
  }

  private void cleanup() {
    long cutoff = System.currentTimeMillis() - ROOM_TTL;
    rooms.entrySet().removeIf((entry) -> entry.getValue().updated < cutoff);
  }

  private static final class Room {
    private final String code;
    private String startWord;
    private String hostId;
    private final List<Player> players = new ArrayList<>();
    private final List<Move> chain = new ArrayList<>();
    private int turn;
    private long updated;

    private Room(String code, String startWord) {
      this.code = code;
      this.startWord = startWord;
    }
  }

  private static final class Player {
    private final String id;
    private final String name;
    private int score;

    private Player(String id, String name) {
      this.id = id;
      this.name = name;
    }
  }

  private record Move(String player, String word, String meaning) {
  }
}
