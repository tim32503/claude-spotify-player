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
| DJ 模式：把 BPM 和調性相近的歌接在一起播 | 要 |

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

## DJ 模式

按唱片圖示，選一張歌單，就會從現在這首開始，把歌單裡 BPM 和調性相近的歌排在一起播。

- **BPM 優先**：下一首的速度盡量差在 8% 以內，再挑調性最合的。一半和兩倍的速度算相同。
- **調性優先**：先挑調性相容的（依 Camelot wheel），再挑速度最近的。
- 沒有完全符合的歌時會挑最接近的，不會中斷。
- 每次最多讀歌單的前 500 首，排出 100 首。查不到 BPM 或調性的歌會略過。
- 只能用你自己建立或共同編輯的歌單，這是 Spotify 的限制。
- 開始時會關掉隨機播放和單曲循環。播放其他歌就會結束 DJ 模式。
- 歌曲是一首接一首播，不會重疊混音。

想先知道你的歌查不查得到資料，可以在 Spotify 桌面版選取歌曲、按 Cmd+C，再執行（需要 Node.js 18 以上）：

```bash
pbpaste | node scripts/reccobeats-check.mjs
```

## 資料會傳到哪裡

- **播放控制**：用 AppleScript 直接控制這台 Mac 上的 Spotify。
- **封面和歌單名稱**：向 Spotify 的伺服器取得。
- **歌詞**：打開歌詞時，歌名、歌手、專輯和長度會傳給 [LRCLIB](https://lrclib.net) 查詢；關著就不會傳。
- **BPM 和調性**：使用 DJ 模式時，歌單裡的歌曲和現在這首的 Spotify ID 會傳給 [ReccoBeats](https://reccobeats.com) 查詢，結果存在這台電腦；不用就不會傳。
- **登入憑證**：存在 macOS 鑰匙圈的 `claude-spotify-player`，按「登出」就會刪除。

## 開發

```bash
claude plugin validate .
claude plugin test .
```

## 聲明

這是個人作品，與 Spotify AB、LRCLIB、ReccoBeats 或 Anthropic 沒有從屬或合作關係。Spotify 是 Spotify AB 的商標。

[MIT](LICENSE)
