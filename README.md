# Sidetrack

在 Claude Code 的聊天旁邊控制音樂（for Spotify）：寫程式時不用切換視窗就能換歌、找歌單。想看歌詞，可以另外安裝獨立的歌詞外掛。

Two Claude Code mods: `sidetrack` puts playback, playlists, search and likes in a pane beside the chat, for Spotify; the other, installed on its own, follows synced lyrics. macOS only; the interface is in Traditional Chinese.

這個 repo 有兩個外掛，各自安裝、互不依賴：

| 外掛 | 做什麼 | 使用 Spotify Web API |
|---|---|---|
| `sidetrack` | 播放控制、歌單、搜尋、按讚 | 登入後才會 |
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

安裝前請先閱讀[隱私權政策](PRIVACY.md)。登入 Spotify 時，還需要同意[使用者協議](TERMS.md)。

終端機，播放面板：

```bash
claude plugin install sidetrack --marketplace tim32503/sidetrack
```

終端機，歌詞（選用）：

```bash
claude plugin install synced-lyrics --marketplace tim32503/sidetrack
```

桌面 app：按輸入框旁的 **+** → **Plugins** → **Add marketplace**，填 `tim32503/sidetrack`，再把要用的外掛按 **Add plugin**。

開新的 session 後面板會自動出現；關掉後輸入 `/sidetrack`（播放面板）或 `/lyrics`（歌詞）可以再打開。第一次使用時，macOS 會詢問是否允許控制 Spotify，請按允許。

## 登入 Spotify（選用）

每個人要用自己的 Spotify 應用程式：

1. 在面板按歌單圖示，閱讀使用者協議和隱私權政策，再按「我已閱讀並同意」。
2. 到 [Spotify 開發者網站](https://developer.spotify.com/dashboard/create) 建立應用程式。依照 Spotify 的規定，名稱不能含 Spotify，也不能以 Spot 開頭。
3. Redirect URI 填 `http://127.0.0.1:43879/callback`，要一字不差。
4. 回到面板，貼上 **Client ID**。不需要 Client Secret，也不要貼給任何人。
5. 按「登入 Spotify」，在瀏覽器同意授權。

Spotify 的登入最長 180 天，到期後面板會請你重新登入。

## 登出和刪除資料

在面板按歌單圖示 → **管理** → **登出並刪除資料**。登入資料、Client ID、貼上的連結和釘選都會一起刪除。要撤回授權，再到 [Spotify 帳號的應用程式頁面](https://www.spotify.com/account/apps/)移除你的應用程式。

移除外掛前請先做這一步，因為移除外掛不會刪掉鑰匙圈裡的登入資料。

## 從 2.x 或更早的版本升級

外掛從 `spotify-player` 改名為 `sidetrack`，不會自動更新，要重新安裝：

```bash
claude plugin marketplace remove claude-spotify-player
```

接著依照上面的步驟安裝。需要重新貼上 Client ID 並登入，貼上的歌單連結和釘選也要重新加入。

舊版的登入資料會在你重新登入時刪除。如果不打算再登入，執行這行刪除：

```bash
security delete-generic-password -a spotify-player -s claude-spotify-player
```

歌詞從 2.0 開始是獨立外掛，想看歌詞請另外安裝 `synced-lyrics`。DJ 模式已移除。

## 資料會傳到哪裡

播放、音量和進度只在這台 Mac 上控制。封面、歌單名稱、登入，以及登入後的歌單、搜尋、按讚和循環，會連到 Spotify；裝了 `synced-lyrics` 並開著歌詞面板時，歌曲資訊會傳給 [LRCLIB](https://lrclib.net) 查歌詞。完整說明請看[隱私權政策](PRIVACY.md)。

## 開發

```bash
claude plugin validate player
claude plugin test player
claude plugin validate lyrics
claude plugin test lyrics
```

## 聲明

這是個人作品，與 Spotify AB、LRCLIB 或 Anthropic 沒有從屬或合作關係。Spotify 是 Spotify AB 的商標。

原始碼採用 [MIT](LICENSE) 授權。`player/hooks/brand.ts` 裡的 Spotify 標誌和按讚圖示屬於 Spotify AB，不在 MIT 授權範圍內，使用時須遵守 [Spotify 開發者條款](https://developer.spotify.com/terms)。
