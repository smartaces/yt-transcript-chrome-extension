var AUTO_EXPORT_KEY = 'autoExport';
var toggle = document.getElementById('autoExport');
var statusEl = document.getElementById('status');

function setStatus(enabled) {
  statusEl.textContent = enabled
    ? 'Auto mode: watch pages will visibly run and download the combined Markdown export.'
    : 'Manual mode: use the on-page blue button to export.';
}

chrome.storage.sync.get({ autoExport: false }, function (items) {
  toggle.checked = !!items[AUTO_EXPORT_KEY];
  setStatus(toggle.checked);
});

toggle.addEventListener('change', function () {
  var enabled = !!toggle.checked;
  chrome.storage.sync.set({ autoExport: enabled }, function () {
    setStatus(enabled);
  });
});
