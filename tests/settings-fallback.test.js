// Final-fallback picker: every model (including pricier ones) is listed, and changing the
// model/effort select no longer re-renders back to the saved/default value.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const home = read('home-menu.js'), index = read('index.html');
assert(/st\.fallbackModels \|\| st\.models/.test(home), 'fallback picker uses the uncapped fallbackModels list');
assert(/let guestProv = "", lfProv = "", lfModel = "", lfEffort = "";/.test(home), 'fallback selection state tracked');
assert(/const lpModels = lfOpts\.filter/.test(home) && /lfModel && lpModels\.some/.test(home), 'model selection remembered across render');
assert(/const leff = lfEffort && lfEfforts\.includes/.test(home), 'effort selection remembered across render');
assert(/matches\("\[data-lfprov\]"\)\) \{ lfProv = e\.target\.value; lfModel = ""; lfEffort = ""; renderAgent\(\)/.test(home), 'brand change resets dependent selections');
assert(/matches\("\[data-lfmodel\]"\)\) \{ lfModel = e\.target\.value;/.test(home), 'model change stores lfModel before rendering');
assert(/matches\("\[data-lfeff\]"\)\) \{ lfEffort = e\.target\.value; \}/.test(home), 'effort change stores lfEffort');
assert(/if \(r\?\.ok\) \{ lfProv = ""; lfModel = ""; lfEffort = ""; \}/.test(home), 'save clears local picker state');
assert(/home-menu\.js\?v=(3\d|[4-9]\d)/.test(index), 'home-menu cache-bust bumped');
const cat = read('server/internal/ai/catalog.go'), ep = read('server/internal/httpapi/endpoints.go'), py = read('remote_server.py');
assert(/func \(c \*Catalog\) ModelsAll\(/.test(cat) && /func \(c \*Catalog\) models\(keys map\[string\]string, costCap bool\)/.test(cat), 'Go uncapped ModelsAll');
assert(/out\["fallbackModels"\] = s\.Catalog\.ModelsAll/.test(ep), 'owner status exposes fallbackModels');
assert(/def all_model_lists\(/.test(py) && /"fallbackModels": all_model_lists\(\)/.test(py), 'Python twin exposes fallbackModels');
console.log('✓ final fallback picker lists and keeps every model');
