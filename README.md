# 美食雷達（food-radar-tw）

在地圖上點一下、或用目前位置，找台灣附近的餐廳、咖啡廳、速食和冰店。

**網站：https://isaacyoung2100.github.io/food-radar-tw/**

- 依料理分類（早餐、中式、日式、韓式、泰式、越式、火鍋、西式、咖啡廳、飲料甜點、素食…）、店的種類篩選
- 關鍵字搜尋店名、料理、地址：不分「台／臺」與全形半形，用空白隔開的詞要全部符合（「大安 拉麵」）
- **現在營業中**：照 OSM 上寫的營業時間判斷；沒寫營業時間的店不算營業中。
  營業時間換成中文顯示（「週一至週五 11:00–21:00；週六、週日 公休」），看不懂的寫法照原文顯示
- Google 地圖連結：沒有地址的店（OSM 上超過一半）會帶座標，只找那附近，不會開到別家分店
- 下次打開會回到上次看的地點與範圍
- 素食友善、可外帶、有 Wi-Fi 等標記
- 找相似的店：同分類、料理相同、3 公里內，越近越前面
- 收藏、👍／👎（只存在自己瀏覽器的 localStorage，不上傳）
- 每張卡片都有「到 OpenStreetMap 修正」的連結，資料錯了可以直接去改

## 資料從哪裡來

全部來自 [OpenStreetMap](https://www.openstreetmap.org/copyright)（ODbL 授權），
由 GitHub Actions 每週一從 [Geofabrik](https://download.geofabrik.de/asia/taiwan.html) 下載台灣的 OSM 檔重建。

**網站只顯示 OSM 上真的有的欄位**：名稱、位置、料理、營業時間、地址、電話、網站、素食與外帶等標記。
OSM 沒有評分、評論數和網紅推薦，所以網站也沒有。

頁尾的「更新於」是 OSM 資料本身的日期（讀檔頭），不是程式哪一天跑的。
店名上寫明「歇業」「停業」的店不收。

> 2026-12 以前的版本用亂數產生星等、評論數、評論文字與「雷達圖」，還會把真實 YouTuber 的名字隨機掛在店家上，
> 每週更新也一直抓不到資料卻顯示成功。這些都已經拿掉或修好，見 git 歷史。

## 結構

```
collector/collect.py     讀 .osm.pbf，篩出有名字的餐飲店，切成 0.02° 方格寫到 web/data/
collector/classifier.py  依店名與 OSM cuisine 分類（關鍵字規則；判斷順序寫在檔案開頭）
web/                     網站本體（純前端，直接部署到 GitHub Pages）
  index.html, style.css, app.js   畫面
  lib.js                 篩選、排序、找相似、方格計算（不碰 DOM，有測試）
  hours.js               解析 OSM opening_hours，看不懂的寫法回傳「不知道」
  data/                  收集器的產出，由 Actions 每週 commit 回來
extension/               Chrome 擴充功能：點圖示就開網站
tests/                   pytest（收集器）與 node --test（前端邏輯）
```

## 本機開發

```bash
pip install -r requirements.txt
python -m pytest -q tests          # 收集器
node --test tests/*.test.mjs       # 前端邏輯
python -m http.server 8000 --directory web   # 開 http://localhost:8000
```

重建資料（要先下載約 330 MB 的台灣 OSM 檔）：

```bash
curl -L -o taiwan.osm.pbf https://download.geofabrik.de/asia/taiwan-latest.osm.pbf
python collector/collect.py taiwan.osm.pbf
```

新資料比上一版少超過 25% 時收集器會拒絕覆蓋（`--force` 可略過），避免下載出問題時把網站清空。

## 部署

`.github/workflows/deploy-and-refresh.yml`：

- 推送到 main：跑測試，用 repo 裡的 `web/data` 部署
- 每週一 09:00（台北）或手動執行：重建資料 → commit 回 main → 部署。
  重建失敗會沿用上一版資料部署，但這次執行會標成失敗，GitHub 會寄信通知
- 每週的資料 commit 也讓 repo 保持有動靜，GitHub 不會因為 60 天沒活動而停掉排程

## 擴充功能

`chrome://extensions` → 開啟開發人員模式 → 載入未封裝項目 → 選 `extension/` 資料夾。
點工具列的圖示會在新分頁打開網站。
