// Keep the review open while the user switches tabs to fetch original files.
// The source URL (which may contain private query parameters) stays out of the URL bar.
chrome.action.onClicked.addListener((tab) => {
  chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') + '#' + tab.id })
})
