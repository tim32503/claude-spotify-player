# claude-spotify-player

在 Claude Code 的聊天旁邊控制 Spotify：寫程式時不用切換視窗就能換歌、看歌詞、找歌單。

A Claude Code mod that puts Spotify controls, synced lyrics, playlists, search and likes in a pane beside the chat. macOS only; the interface is in Traditional Chinese.

<p align="center">
  <img src="docs/screenshot.png" width="280" alt="Spotify 面板：歌曲資訊、進度條、播放控制、歌詞和歌單">
</p>
<p align="center"><sub>專輯封面和歌詞因版權已模糊處理，實際使用時會正常顯示。</sub></p>

## 功能

| 功能 | 需要登入 Spotify |
|---|---|
| 播放／暫停、上下首、隨機、循環、音量、拖曳進度條 | 不用 |
| 同步歌詞，點一句就跳到那裡 | 不用 |
| 貼上歌單、專輯或歌手連結，存起來隨時播放 | 不用 |
| 把常用歌單釘選在最前面 | 不用 |
| 列出帳號裡的所有歌單 | 要 |
| 搜尋歌曲、專輯和歌單 | 要 |
| 按讚、單曲循環 | 要 |

## 需求

- macOS，並安裝 Spotify 桌面版
- Claude Code 2.1.317 以上（圖示按鈕需要較新的桌面 app；終端機會顯示文字按鈕）
- 登入功能需要 Spotify Premium

## 安裝

終端機：

```bash
claude plugin install spotify-player --marketplace tim32503/claude-spotify-player
```

桌面 app：按輸入框旁的 **+** → **Plugins** → **Add marketplace**，填 `tim32503/claude-spotify-player`，再按 **Add plugin**。

開新的 session 後面板會自動出現；關掉後輸入 `/spotify` 可以再打開。第一次使用時，macOS 會詢問是否允許控制 Spotify，請按允許。

## 登入 Spotify（選用）

每個人要用自己的 Spotify 應用程式：

1. 到 [Spotify 開發者網站](https://developer.spotify.com/dashboard/create) 建立應用程式。
2. Redirect URI 填 `http://127.0.0.1:43879/callback`，要一字不差。
3. 在面板按歌單圖示，貼上 **Client ID**。不需要 Client Secret，也不要貼給任何人。
4. 按「登入 Spotify」，在瀏覽器同意授權。

Spotify 的登入最長 180 天，到期後面板會請你重新登入。

## 資料會傳到哪裡

- **播放控制**：用 AppleScript 直接控制這台 Mac 上的 Spotify。
- **封面和歌單名稱**：向 Spotify 的伺服器取得。
- **歌詞**：打開歌詞時，歌名、歌手、專輯和長度會傳給 [LRCLIB](https://lrclib.net) 查詢；關著就不會傳。
- **登入憑證**：存在 macOS 鑰匙圈的 `claude-spotify-player`，按「登出」就會刪除。

## 開發

```bash
claude plugin validate .
claude plugin test .
```

## 聲明

這是個人作品，與 Spotify AB、LRCLIB 或 Anthropic 沒有從屬或合作關係。Spotify 是 Spotify AB 的商標。

[MIT](LICENSE)
