package com.ctmc.verify;

import org.bukkit.Bukkit;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;

public class CTMCVerify extends JavaPlugin implements Listener {

    private String apiUrl;
    private String apiKey;
    private String syncUrl;
    private int syncInterval;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        apiUrl = getConfig().getString("api-url", "http://localhost:3000/api/game/confirm-verify");
        apiKey = getConfig().getString("api-key", "");
        syncUrl = getConfig().getString("sync-url", "http://localhost:3000/api/inventory/sync");
        syncInterval = Math.max(10, getConfig().getInt("sync-interval", 60));

        getServer().getPluginManager().registerEvents(this, this);
        startInventorySync();

        getLogger().info("WebBind v1.5 已启用 - DAT 文件推送模式");
        getLogger().info("  背包同步: " + syncUrl + " (每 " + syncInterval + " 秒)");
    }

    @Override
    public void onDisable() {
        // 关闭时不再推送（scheduler 已停，异步任务不会执行）
        getLogger().info("WebBind 已卸载");
    }

    // 玩家退出时推送 .dat（延迟 1 秒等 Minecraft 保存）
    @EventHandler
    public void onPlayerQuit(PlayerQuitEvent event) {
        Player player = event.getPlayer();
        Bukkit.getScheduler().runTaskLater(this, () -> syncPlayerDat(player), 20L);
    }

    private record Snapshot(UUID id, String name, Path path) {}
    private record Sent(String digest, long time) {}
    private final Map<UUID, Snapshot> pending = new LinkedHashMap<>();
    private final Map<UUID, Sent> confirmed = new java.util.concurrent.ConcurrentHashMap<>();
    private boolean busy;
    private org.bukkit.scheduler.BukkitTask timer;

    // Bukkit state and queue are accessed only on the server thread.
    private void enqueue(Player player, boolean force) {
        if (syncUrl.isBlank() || apiKey.length()<32) return;
        UUID id = player.getUniqueId();
        Path file = Bukkit.getWorlds().get(0).getWorldFolder().toPath()
            .resolve("playerdata").resolve(id + ".dat");
        if (force) confirmed.remove(id);
        pending.put(id, new Snapshot(id,player.getName(),file));
    }

    private void startInventorySync() {
        if (timer != null) timer.cancel();
        long ticks = syncInterval * 20L;
        timer = Bukkit.getScheduler().runTaskTimer(this, () -> {
            for (Player player : Bukkit.getOnlinePlayers()) enqueue(player,false);
            drain();
        }, ticks, ticks);
    }

    private void syncPlayerDat(Player player) {
        enqueue(player,true);
        drain();
    }

    private void drain() {
        if (busy || pending.isEmpty() || syncUrl.isBlank() || apiKey.length()<32) return;
        var work = new ArrayList<>(pending.values());
        pending.clear();
        busy = true;
        final String url=syncUrl, key=apiKey;
        Bukkit.getScheduler().runTaskAsynchronously(this, () -> {
            List<Snapshot> failed = new ArrayList<>();
            try {
                long now=System.currentTimeMillis();
                confirmed.values().removeIf(entry -> now-entry.time() >= 1800000L);
                var buffer = new ByteArrayOutputStream();
                var out = new DataOutputStream(buffer);
                Map<Snapshot,Sent> batch = new LinkedHashMap<>();
                for (Snapshot item : work) {
                    try {
                        if (!Files.isRegularFile(item.path()) || Files.size(item.path())>9*1024*1024) {
                            failed.add(item);
                            continue;
                        }
                        byte[] data=Files.readAllBytes(item.path());
                        byte[] name=item.name().getBytes(StandardCharsets.UTF_8);
                        String digest=url+":"+item.name()+":"+HexFormat.of().formatHex(
                            java.security.MessageDigest.getInstance("SHA-256").digest(data));
                        Sent previous=confirmed.get(item.id());
                        if (previous!=null && previous.digest().equals(digest)) continue;
                        if (batch.size()>=32 || buffer.size()+data.length+name.length+41>10*1024*1024)
                            upload(url,key,buffer,batch,failed);
                        out.writeBytes(item.id().toString());
                        out.writeByte(name.length);
                        out.write(name);
                        out.writeInt(data.length);
                        out.write(data);
                        batch.put(item,new Sent(digest,now));
                    } catch (Exception error) {
                        failed.add(item);
                    }
                }
                upload(url,key,buffer,batch,failed);
            } finally {
                Bukkit.getScheduler().runTask(this, () -> {
                    busy=false;
                    if (!failed.isEmpty()) getLogger().warning("背包同步待重试: "+failed.size());
                    boolean queued = !pending.isEmpty();
                    for (Snapshot item:failed) pending.putIfAbsent(item.id(),item);
                    if (queued) drain();
                });
            }
        });
    }

    private void upload(String url,String key,ByteArrayOutputStream bytes,
                        Map<Snapshot,Sent> batch,List<Snapshot> failed) {
        if (batch.isEmpty()) return;
        HttpURLConnection connection=null;
        try {
            connection=(HttpURLConnection)new URL(url).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(15000);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type","application/octet-stream");
            connection.setRequestProperty("X-API-Key",key);
            connection.setFixedLengthStreamingMode(bytes.size());
            try (OutputStream stream=connection.getOutputStream()) {bytes.writeTo(stream);}
            if (connection.getResponseCode()!=200) throw new IOException("Upload rejected");
            try (InputStream stream=connection.getInputStream()) {
                String result=new String(stream.readNBytes(4096),StandardCharsets.UTF_8);
                if (extractJsonInt(result,"synced")!=batch.size()) throw new IOException("Partial batch");
            }
            batch.forEach((item,state)->confirmed.put(item.id(),state));
        } catch (IOException error) {
            failed.addAll(batch.keySet());
        } finally {
            if (connection!=null) connection.disconnect();
            batch.clear();
            bytes.reset();
        }
    }

    // ===== 绑定命令 =====
    @Override
    public boolean onCommand(CommandSender sender, Command cmd, String label, String[] args) {
        if (args.length == 1 && "reload".equalsIgnoreCase(args[0])) {
            reloadConfig();
            apiUrl = getConfig().getString("api-url", "http://localhost:3000/api/game/confirm-verify");
            apiKey = getConfig().getString("api-key", "");
            syncUrl = getConfig().getString("sync-url", "http://localhost:3000/api/inventory/sync");
            syncInterval = Math.max(10, getConfig().getInt("sync-interval", 60));
            confirmed.clear();
            startInventorySync();
            sender.sendMessage("§a[WebBind] 配置已重载");
            sender.sendMessage("§7  API地址: " + apiUrl);
            sender.sendMessage("§7  同步间隔: " + syncInterval + "秒");
            getLogger().info("配置已重载 - API: " + apiUrl);
            return true;
        }

        if (!(sender instanceof Player)) {
            sender.sendMessage("§c该命令只能由玩家执行");
            return true;
        }

        Player player = (Player) sender;

        // /bind sync 或 /bind 同步 — 立即推送一次玩家 .dat 到 Web 端
        if (args.length == 1 && ("sync".equalsIgnoreCase(args[0]) || "同步".equals(args[0]))) {
            player.sendMessage("§e正在同步玩家数据到网站...");
            syncPlayerDat(player);
            // 延迟 200ms 后给个反馈（HTTP 是异步的，给玩家即时提示）
            Bukkit.getScheduler().runTaskLater(this, () -> {
                player.sendMessage("§a✔ 同步请求已发送，请稍后刷新个人中心");
            }, 10L);
            return true;
        }

        if (args.length != 1) {
            player.sendMessage("§c用法: /" + label + " <验证码> | sync | reload");
            return true;
        }

        String code = args[0];
        if (!code.matches("\\d{6}")) {
            player.sendMessage("§c验证码格式错误，应为6位数字");
            return true;
        }

        player.sendMessage("§e正在验证...");
        final String playerName=player.getName(), playerId=player.getUniqueId().toString();
        final String endpoint=apiUrl, secret=apiKey;

        Bukkit.getScheduler().runTaskAsynchronously(this, () -> {
            try {
                String urlStr = endpoint
                    + "?code=" + URLEncoder.encode(code, "UTF-8")
                    + "&playerName=" + URLEncoder.encode(playerName, "UTF-8")
                    + "&uuid=" + URLEncoder.encode(playerId, "UTF-8");

                URL urlObj = new URL(urlStr);
                HttpURLConnection conn = (HttpURLConnection) urlObj.openConnection();
                conn.setRequestMethod("GET");
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("X-API-Key", secret);
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);

                int status = conn.getResponseCode();
                BufferedReader reader;
                if (status >= 200 && status < 300) {
                    reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
                } else {
                    reader = new BufferedReader(new InputStreamReader(conn.getErrorStream(), StandardCharsets.UTF_8));
                }

                StringBuilder response = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) {
                    response.append(line);
                }
                reader.close();
                conn.disconnect();

                final String respStr = response.toString();
                getLogger().fine("[绑定] HTTP " + status);

                // 回到主线程处理 UI
                Bukkit.getScheduler().runTask(CTMCVerify.this, () -> {
                    if (respStr.contains("\"success\":true")) {
                        player.sendMessage("§a绑定成功！" + extractMessage(respStr));
                        // 绑定成功后立即同步一次玩家 .dat，让 Web 端立刻可看
                        player.sendMessage("§7  正在同步玩家数据...");
                        syncPlayerDat(player);
                    } else if (respStr.contains("\"error\"")) {
                        player.sendMessage("§c" + extractMessage(respStr));
                    } else {
                        player.sendMessage("§c验证失败，请重试");
                    }
                });
            } catch (Exception e) {
                getLogger().warning("验证请求失败: " + e.getMessage());
                Bukkit.getScheduler().runTask(CTMCVerify.this, () -> {
                    player.sendMessage("§c无法连接到验证服务器，请联系管理员");
                });
            }
        });
        return true;
    }

    private String extractMessage(String json) {
        if (json.contains("\"message\":\"")) {
            int s = json.indexOf("\"message\":\"") + 11;
            int e = json.indexOf("\"", s);
            if (e > s) return json.substring(s, e);
        }
        if (json.contains("\"error\":\"")) {
            int s = json.indexOf("\"error\":\"") + 9;
            int e = json.indexOf("\"", s);
            if (e > s) return json.substring(s, e);
        }
        return "未知响应";
    }

    private String extractJsonString(String json, String key) {
        String search = "\"" + key + "\":\"";
        if (json.contains(search)) {
            int s = json.indexOf(search) + search.length();
            // 处理转义字符
            StringBuilder result = new StringBuilder();
            for (int i = s; i < json.length(); i++) {
                char c = json.charAt(i);
                if (c == '"') break;
                if (c == '\\' && i + 1 < json.length()) {
                    char next = json.charAt(i + 1);
                    if (next == '"') { result.append('"'); i++; continue; }
                    if (next == '\\') { result.append('\\'); i++; continue; }
                    if (next == 'n') { result.append('\n'); i++; continue; }
                    if (next == '/') { result.append('/'); i++; continue; }
                }
                result.append(c);
            }
            return result.toString();
        }
        return null;
    }

    private int extractJsonInt(String json, String key) {
        String search = "\"" + key + "\":";
        if (json.contains(search)) {
            int s = json.indexOf(search) + search.length();
            int e = json.indexOf(",", s);
            if (e < 0) e = json.indexOf("}", s);
            if (e > s) {
                try {
                    return Integer.parseInt(json.substring(s, e).trim());
                } catch (NumberFormatException ignored) {}
            }
        }
        return 0;
    }
}
