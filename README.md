<p align="center">
  <img src="docs/logo.png" width="96" alt="Secure Browser logo">
</p>

<h1 align="center">Secure Browser</h1>

<p align="center">
  A Chromium-based browser with country-based proxy selection, multi-tab browsing and built-in proxy health checks.
</p>

<p align="center">
  <b>English</b> · <a href="#繁體中文">繁體中文</a>
</p>

---

## Features

- **Chromium core** — the same rendering engine family as Google Chrome, with a modern tabbed interface.
- **Country-based proxy selection** — pick a country, connect to the fastest working node in that country. The list is sorted by measured latency.
- **Only verified nodes are listed** — every proxy is tested with a real HTTPS (CONNECT) request before it appears. Dead nodes never show up.
- **Live connection badge** — the proxy card currently in use is highlighted in green with a “Connected” badge.
- **Per-tab connection indicator** — every tab shows a dot: **green = loaded through the proxy**, **gray = direct**. Hover a tab to see the exact node.
- **Multi-tab browsing** — new tab, close (including middle-click), switch; each tab keeps its own page, history and navigation state.
- **Right-click menu** — on a link: *Open link in new tab*, *Copy link address*. On the page: back / forward / reload / copy selection.
- **Third-party sign-in** — “Sign in with Google” and similar OAuth buttons open a real popup window (with the opener chain intact), so Google / Apple / Microsoft sign-in works. Plain `target="_blank"` links still open as tabs.
- **Automatic failover** — if a node dies, the browser re-tests candidates and switches to the fastest working one, then retries the page.
- **Remembers working nodes** — recently verified nodes are retested first on the next launch, so usable results appear in seconds.
- **Understands blocked sites** — when a site blocks the proxy IP (for example Google’s “unusual traffic” page), an explanation panel offers **switch node & retry**, **open without proxy**, or **use Bing** instead of leaving a blank page.
- **Custom window chrome** — frameless window with its own minimize / maximize / close buttons, drag-anywhere header and a bottom status bar.
- **English / 繁體中文** — switchable at runtime and remembered between launches.

## Screenshots

| Main window | Right-click menu |
|---|---|
| ![Main window](docs/screenshot-main.png) | ![Right-click menu](docs/screenshot-menu.png) |

| Page blocked or failed | Tab connection indicators |
|---|---|
| ![Page notice](docs/screenshot-notice.png) | ![Tab connection indicators](docs/screenshot-tabs.png) |

## Install

**Windows 10 / 11 (x64)**

1. **Installer (recommended)** — download `SecureBrowser-Setup-1.0.1.exe`, run it, and follow the wizard. It installs per-user (no administrator required) and creates Start-menu and optional desktop shortcuts.
2. **Portable** — download `Secure Browser-1.0.1.exe` and run it directly. No installation needed.

> The build is not code-signed, so Windows SmartScreen may show a warning. Choose *More info → Run anyway* if you downloaded it from the official release page.

## How to use

1. Launch the app — the proxy list is fetched and tested automatically (the first usable nodes appear within seconds).
2. Choose a country (or leave *All countries*) and click **Connect** / **Connect to fastest in this country**.
3. Type a URL and press **Go** — or open links in new tabs with the right-click menu.

Tips:

- `Ctrl+T` new tab · `Ctrl+W` close tab · `Ctrl+Tab` switch tabs · `Ctrl+L` focus the address bar · `Alt+← / Alt+→` back / forward.
- If a page looks empty or blocked, use the on-page actions instead of switching nodes blindly: free datacenter IPs are often blocked by Google/Cloudflare regardless of the node.

## Free proxies, not a VPN

Secure Browser uses **publicly available free HTTP proxies**, not VPN protocols. Traffic to websites is relayed through the selected proxy, but free proxies are operated by unknown third parties:

- they are **not private** — do not use them for banking, email or anything sensitive;
- they are **unstable** — nodes come and go, which is why the app verifies, ranks and re-checks them;
- many sites (Google, Cloudflare-protected services) **block datacenter IPs** — switching nodes usually does not help.

For real privacy and stability, use a proper VPN client (for example Proton VPN, Windscribe or hide.me) when you need one.

## Privacy

- No account, no telemetry, no analytics.
- The app fetches public proxy lists and uses a free IP-geolocation service to label nodes by country.
- Browsing data stays on your machine (local Chromium profile).

---

## 繁體中文

<p align="center">
  <img src="docs/logo.png" width="72" alt="Secure Browser logo">
</p>

以 **Chromium** 為核心的代理瀏覽器：可依國家挑選代理、多分頁瀏覽，並內建代理健康檢查。

### 功能

- **Chromium 核心** — 與 Google Chrome 同家族的渲染引擎，現代化分頁介面。
- **依國家選代理** — 選擇國家後，一鍵連上該國延遲最低且可用的節點；列表依實測延遲排序。
- **只列出通過驗證的節點** — 每個代理都先用真實的 HTTPS（CONNECT）請求測試，通過才顯示，死節點不會出現在列表。
- **目前連線節點高亮** — 正在使用的代理卡片會以綠色背景＋「已連線」徽標標示。
- **每個分頁的線路標示** — 分頁上的圓點：**綠色＝經代理載入**、**灰色＝直連**；滑鼠移到分頁可看節點 IP:port。
- **多分頁** — 新增、關閉（含中鍵）、切換；每個分頁各自保留頁面、歷史與導航狀態。
- **右鍵選單** — 連結上：*在新分頁開啟連結*、*複製連結網址*；頁面上：上一頁 / 下一頁 / 重新載入 / 複製選取文字。
- **第三方登入** — 「使用 Google 登入」等 OAuth 按鈕會開啟真正的彈出視窗（保留 opener 鏈），Google / Apple / Microsoft 登入可正常完成；一般 `target="_blank"` 連結仍開啟為分頁。
- **自動降級** — 節點失效時，自動重測候選並切換到當下最快的可用節點，再重試頁面。
- **記住可用節點** — 下次啟動優先複測上次可用的節點，通常幾秒內就有結果。
- **看得懂被封鎖的網站** — 例如 Google 的「異常流量」頁，會顯示說明層並提供 **換節點重試 / 直連開啟 / 改用 Bing**，而不是留下一片空白。
- **自訂視窗** — 無邊框視窗、自繪最小化/最大化/關閉按鈕、可拖曳的標題列，底部狀態列顯示頁面標題與線路。
- **English / 繁體中文** — 隨時切換，選擇會保留。

### 截圖

| 主視窗 | 右鍵選單 |
|---|---|
| ![主視窗](docs/screenshot-main.png) | ![右鍵選單](docs/screenshot-menu.png) |

| 頁面被封鎖或載入失敗 | 分頁線路標示 |
|---|---|
| ![封鎖/失敗提示](docs/screenshot-notice.png) | ![分頁線路](docs/screenshot-tabs.png) |

### 安裝

**Windows 10 / 11 (x64)**

1. **安裝檔（建議）** — 下載 `SecureBrowser-Setup-1.0.1.exe` 執行安裝精靈。採「每位使用者」安裝，不需要系統管理員權限，會建立開始功能表與（選用）桌面捷徑。
2. **免安裝版** — 下載 `Secure Browser-1.0.1.exe` 直接執行。

> 目前未做程式碼簽章，Windows SmartScreen 可能提示。若你是從官方 Release 頁面下載，選擇「更多資訊 → 仍要執行」即可。

### 使用方式

1. 啟動後會自動抓取並實測代理（幾秒內就會出現第一批可用節點）。
2. 選擇國家（或保持「全部國家」），按 **連接** 或 **一鍵連接該國最快節點**。
3. 輸入網址按 **前往**；或在連結上按右鍵選擇「在新分頁開啟連結」。

小提示：

- `Ctrl+T` 新分頁、`Ctrl+W` 關閉分頁、`Ctrl+Tab` 切換分頁、`Ctrl+L` 聚焦網址列、`Alt+← / Alt+→` 上一頁 / 下一頁。
- 若頁面空白或被封鎖，優先使用頁面上的三個動作（換節點 / 直連 / 改用 Bing）；免費機房 IP 被 Google、Cloudflare 封鎖是常態，盲目換節點通常無效。

### 免費代理，不是 VPN

本程式使用的是**公開的免費 HTTP 代理**，不是 VPN 協定。流量會經由所選代理轉發，但免費代理由不明第三方營運：

- **沒有隱私保障** — 請勿用於網銀、Email 或其他敏感用途；
- **不穩定** — 節點來來去去，因此程式會驗證、排序並持續複測；
- **許多網站會封鎖機房 IP**（Google、Cloudflare 保護的服務）— 換節點通常沒用。

需要真正的隱私與穩定度時，請改用正式的 VPN 用戶端（例如 Proton VPN、Windscribe、hide.me）。

### 隱私

- 無帳號、無遙測、無分析。
- 只會抓取公開代理清單，並使用免費 IP 地理位置服務標示節點國家。
- 瀏覽資料留在本機（本機 Chromium 設定檔）。

---

<p align="center"><sub>Built with Electron / Chromium · Windows 10 / 11 x64</sub></p>
