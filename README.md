# claude-spotify-player

在 Claude Code 的聊天旁邊控制 Spotify：寫程式時不用切換視窗就能換歌、找歌單。想看歌詞，可以另外安裝獨立的歌詞外掛。

Two Claude Code mods: one puts Spotify controls, playlists, search and likes in a pane beside the chat; the other, installed on its own, follows synced lyrics. macOS only; the interface is in Traditional Chinese.

這個 repo 有兩個外掛，各自安裝、互不依賴：

| 外掛 | 做什麼 | 使用 Spotify Web API |
|---|---|---|
| `spotify-player` | 播放控制、歌單、搜尋、按讚 | 登入後才會 |
| `synced-lyrics` | 同步歌詞 | 不會 |

## 播放面板的功能

| 功能 | 需要登入 Spotify |
|---|---|
| 播放／暫停、上下首、隨機、循環、音量、拖曳進度條 | 不用 |
| 貼上歌單、專輯或歌手連結，存起來隨時播放 | 不用 |
| 把常用歌單釘選在最前面 | 不用 |
| 列出帳號裡的所有歌單 | 要 |
| 搜尋歌曲、專輯和歌單 | 要 |
| 按讚、單曲循環 | 要 |

## 需求

- macOS，並安裝 Spotify 桌面版
- Claude Code 2.1.317 以上（圖示按鈕需要較新的桌面 app；終端機會顯示文字按鈕）
- 播放面板的登入功能需要 Spotify Premium

## 安裝

終端機，播放面板：

```bash
claude plugin install spotify-player --marketplace tim32503/claude-spotify-player
```

終端機，歌詞（選用）：

```bash
claude plugin install synced-lyrics --marketplace tim32503/claude-spotify-player
```

桌面 app：按輸入框旁的 **+** → **Plugins** → **Add marketplace**，填 `tim32503/claude-spotify-player`，再把要用的外掛按 **Add plugin**。

開新的 session 後面板會自動出現；關掉後輸入 `/spotify`（播放面板）或 `/lyrics`（歌詞）可以再打開。第一次使用時，macOS 會詢問是否允許控制 Spotify，請按允許。

## 登入 Spotify（選用）

每個人要用自己的 Spotify 應用程式：

1. 到 [Spotify 開發者網站](https://developer.spotify.com/dashboard/create) 建立應用程式。
2. Redirect URI 填 `http://127.0.0.1:43879/callback`，要一字不差。
3. 在面板按歌單圖示，貼上 **Client ID**。不需要 Client Secret，也不要貼給任何人。
4. 按「登入 Spotify」，在瀏覽器同意授權。

Spotify 的登入最長 180 天，到期後面板會請你重新登入。

## 從 1.x 升級到 2.0

- **歌詞**改成獨立外掛，想繼續用請安裝 `synced-lyrics`。
- **DJ 模式**已移除。更新後第一次開啟時，會刪掉它之前存在這台電腦的歌曲 ID、BPM 和調性資料。

## 資料會傳到哪裡

- **播放控制**：用 AppleScript 直接控制這台 Mac 上的 Spotify。
- **封面和歌單名稱**：向 Spotify 的伺服器取得。
- **歌詞**：只有安裝 `synced-lyrics` 才有。歌詞面板開著時，歌名、歌手、專輯和長度會傳給 [LRCLIB](https://lrclib.net) 查詢；關掉就不會傳。它只用 AppleScript 讀取播放狀態，不連 Spotify 的伺服器。
- **登入憑證**：存在 macOS 鑰匙圈的 `claude-spotify-player`，按「登出」就會刪除。

## 開發

```bash
claude plugin validate player
claude plugin test player
claude plugin validate lyrics
claude plugin test lyrics
```

## 聲明

這是個人作品，與 Spotify AB、LRCLIB 或 Anthropic 沒有從屬或合作關係。Spotify 是 Spotify AB 的商標。

[MIT](LICENSE)
