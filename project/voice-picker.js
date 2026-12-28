// The list belongs to the modal, not the scrolling (clipped) settings panel.
const settingsPanel = playbackDrawer.querySelector('.drawerBody');
const picker = document.createElement('div');
picker.id = 'picker';
picker.hidden = true;
picker.setAttribute('role', 'listbox');
playbackDrawer.append(picker);
let pickerButton, openingScroll;

function closePicker() {
  if (!pickerButton) return;
  pickerButton.setAttribute('aria-expanded', 'false');
  pickerButton.removeAttribute('aria-activedescendant');
  pickerButton = null;
  picker.hidden = true;
  picker.replaceChildren();
}

function placePicker() {
  const rect = pickerButton.getBoundingClientRect();
  const bounds = playbackDrawer.getBoundingClientRect();
  const edge = 8, gap = 6;
  const below = bounds.bottom - rect.bottom - gap - edge;
  const above = rect.top - bounds.top - gap - edge;
  const up = below < picker.offsetHeight && above > below;
  picker.style.transformOrigin = `${pickerButton === rate ? 'right' : 'left'} ${up ? 'bottom' : 'top'}`;
  picker.style.maxHeight = `${up ? above : below}px`;
  const left = pickerButton === rate ? rect.right - picker.offsetWidth : rect.left;
  picker.style.left = `${Math.max(edge, Math.min(left - bounds.left, bounds.width - picker.offsetWidth - edge))}px`;
  const top = up ? rect.top - gap - picker.offsetHeight : rect.bottom + gap;
  picker.style.top = `${top - bounds.top}px`;
}

function highlightChoice(index) {
  const item = picker.children[index];
  picker.querySelector('.active')?.classList.remove('active');
  item.classList.add('active');
  pickerButton.setAttribute('aria-activedescendant', item.id);
  if (item.offsetTop < picker.scrollTop) picker.scrollTop = item.offsetTop;
  else if (item.offsetTop + item.offsetHeight > picker.scrollTop + picker.clientHeight)
    picker.scrollTop = item.offsetTop + item.offsetHeight - picker.clientHeight;
}

function bindPicker(button, label = button) {
  const name = button.getAttribute('aria-label');
  button.setAttribute('role', 'combobox');
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-controls', picker.id);
  button.setAttribute('aria-expanded', 'false');
  let choices, index;

  function select(i) {
    const [value, text, short = text] = choices[i];
    button.value = value;
    label.textContent = short;
    button.setAttribute('aria-label', `${name}：${text}`);
  }
  function open() {
    closePicker();
    pickerButton = button;
    button.focus({preventScroll:true});
    openingScroll = settingsPanel.scrollTop;
    button.setAttribute('aria-expanded', 'true');
    picker.setAttribute('aria-label', name);
    choices.forEach(([value, text], i) => {
      const item = document.createElement('div');
      item.id = `choice-${i}`;
      item.dataset.value = value;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(value === button.value));
      item.textContent = text;
      item.onclick = () => {
        closePicker();
        if (value === button.value) return;
        select(i);
        button.dispatchEvent(new Event('change', {bubbles:true}));
      };
      picker.append(item);
    });
    picker.style.maxHeight = '';
    picker.hidden = false;
    placePicker();
    index = choices.findIndex(([value]) => value === button.value);
    highlightChoice(index);
  }
  button.onclick = () => pickerButton === button ? closePicker() : open();
  button.onkeydown = event => {
    const key = event.key;
    if (pickerButton !== button) {
      if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
      event.preventDefault();
      open();
      return;
    }
    if (key === 'Tab') return closePicker();
    if (key === 'Escape') closePicker();
    else if (key === 'Enter' || key === ' ') picker.children[index].click();
    else {
      const last = choices.length - 1;
      if (key === 'ArrowDown') index = Math.min(index + 1, last);
      else if (key === 'ArrowUp') index = Math.max(index - 1, 0);
      else if (key === 'Home') index = 0;
      else if (key === 'End') index = last;
      else return;
      highlightChoice(index);
    }
    event.preventDefault();
  };
  return (items, saved, fallback = 0) => {
    choices = items;
    const selected = items.findIndex(([value]) => value === saved);
    select(selected < 0 ? fallback : selected);
  };
}

playbackDrawer.addEventListener('click', event => {
  if (!pickerButton || picker.contains(event.target) || event.target.closest('[aria-controls="picker"]')) return;
  closePicker();
}, true);
// Leave focus on the combobox while navigating the list, including by touch.
picker.onmousedown = event => event.preventDefault();
playbackDrawer.addEventListener('close', closePicker);
playbackDrawer.addEventListener('cancel', event => {
  if (!pickerButton) return;
  event.preventDefault();
  closePicker();
});
// A scroll event queued before the opening click may arrive after it.
settingsPanel.addEventListener('scroll', () => {
  if (pickerButton && settingsPanel.scrollTop !== openingScroll) closePicker();
});
window.addEventListener('resize', closePicker);
window.addEventListener('blur', closePicker);

const setVoiceChoices = bindPicker(voice);
const setModelChoices = bindPicker(model, el('voiceName'));
const models = [
  ['0', 'MiniMax Speech 2.8 Turbo', 'MiniMax'],
  ...recorded ? [] : [['1', 'ElevenLabs TTS v3', 'ElevenLabs']],
  ['2', '浏览器中文朗读', '系统朗读'],
  ...speechAPI ? [['3', '自定义 API', '自定义']] : []
];
function setModel(value) {
  const choices = edition ? models.filter(([id]) => +id >= 2) : models;
  if (edition?.recordings.size) choices.unshift(['4','优先播放已存音频','已存优先']);
  setModelChoices(choices,value);
}
const preferredModel = readPreference('readerModel');
setModel(preferredModel === '3' ? '0' : preferredModel);
bindPicker(rate)([.75,1,1.15,1.25,1.5,1.75,2].map(r => [String(r), r+'×']), rate.value, 1);
