var DEFAULTS = {
  autoExport: false,
  showOverlay: true,
  overlaySize: 'medium',
  delayMin: 3,
  delayMax: 7,
  flashEnabled: true
};

var autoToggle = document.getElementById('autoExport');
var overlayToggle = document.getElementById('showOverlay');
var flashToggle = document.getElementById('flashEnabled');
var sizeSelect = document.getElementById('overlaySize');
var delayMinInput = document.getElementById('delayMin');
var delayMaxInput = document.getElementById('delayMax');
var delayRow = document.getElementById('delayRow');
var autoDesc = document.getElementById('autoDesc');
var contextCard = document.getElementById('contextCard');
var noVideo = document.getElementById('noVideo');
var videoInfo = document.getElementById('videoInfo');
var videoTitle = document.getElementById('videoTitle');

function updateDelayState() {
  delayRow.classList.toggle('disabled', !autoToggle.checked);
  autoDesc.textContent = autoToggle.checked
    ? 'Runs automatically on every watch page'
    : 'Use the on-page button to export';
}

function save(key, value) {
  var obj = {};
  obj[key] = value;
  chrome.storage.sync.set(obj);
}

chrome.storage.sync.get(DEFAULTS, function (items) {
  autoToggle.checked = !!items.autoExport;
  overlayToggle.checked = !!items.showOverlay;
  flashToggle.checked = !!items.flashEnabled;
  sizeSelect.value = items.overlaySize;
  delayMinInput.value = items.delayMin;
  delayMaxInput.value = items.delayMax;
  updateDelayState();
});

autoToggle.addEventListener('change', function () {
  save('autoExport', autoToggle.checked);
  updateDelayState();
});

overlayToggle.addEventListener('change', function () {
  save('showOverlay', overlayToggle.checked);
});

flashToggle.addEventListener('change', function () {
  save('flashEnabled', flashToggle.checked);
});

sizeSelect.addEventListener('change', function () {
  save('overlaySize', sizeSelect.value);
});

delayMinInput.addEventListener('change', function () {
  var v = Math.max(1, Math.min(30, parseInt(delayMinInput.value, 10) || 3));
  delayMinInput.value = v;
  if (v > parseInt(delayMaxInput.value, 10)) {
    delayMaxInput.value = v + 1;
    save('delayMax', v + 1);
  }
  save('delayMin', v);
});

delayMaxInput.addEventListener('change', function () {
  var v = Math.max(2, Math.min(60, parseInt(delayMaxInput.value, 10) || 7));
  delayMaxInput.value = v;
  if (v < parseInt(delayMinInput.value, 10)) {
    delayMinInput.value = v - 1;
    save('delayMin', v - 1);
  }
  save('delayMax', v);
});

chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
  if (!tabs || !tabs[0]) return;
  var tab = tabs[0];

  try {
    var url = new URL(tab.url || '');
    if (url.hostname === 'www.youtube.com' && url.pathname === '/watch' && url.searchParams.get('v')) {
      document.body.classList.add('on-youtube');
      contextCard.classList.add('active');

      var title = (tab.title || '').replace(/\s*-\s*YouTube\s*$/i, '').trim();
      if (title) {
        noVideo.style.display = 'none';
        videoInfo.style.display = 'block';
        videoTitle.textContent = title;
      } else {
        noVideo.textContent = 'YouTube video detected';
      }
    }
  } catch (e) {}
});
