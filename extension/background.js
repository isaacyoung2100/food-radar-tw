// 擴充功能只是捷徑：點工具列圖示就在新分頁打開網站。
// 網站本身在 GitHub Pages，資料每週更新，擴充功能不必跟著改版。
const SITE = "https://isaacyoung2100.github.io/food-radar-tw/";

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: SITE });
});
