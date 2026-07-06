chrome.runtime.onMessage.addListener(function (msg, sender) {
  if (msg.type === 'TRANSCRIPT_READY') {
    chrome.storage.sync.get({ flashEnabled: true }, function (items) {
      if (!items.flashEnabled) return;
      chrome.action.setBadgeText({ text: '!' });
      chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
      setTimeout(function () {
        chrome.action.setBadgeText({ text: '' });
      }, 2000);
    });
  }

  if (msg.type === 'TRANSCRIPT_CLEARED') {
    chrome.action.setBadgeText({ text: '' });
  }
});
