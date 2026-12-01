'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const INVOKE = new Set([
  'app:ready',
  'file:read',
  'file:write',
  'dialog:open',
  'dialog:open-image',
  'dialog:save',
  'dialog:unsaved',
  'dialog:message',
  'path:relative',
  'image:save',
  'recent:clear',
  'win:new',
  'win:theme',
  'win:close',
  'app:quit',
  'edit:native',
  'clipboard:write',
  'shell:open',
  'shell:reveal',
  'print',
  'export:pdf',
]);
const EVENTS = new Set(['open-files', 'app:request-close']);

contextBridge.exposeInMainWorld('api', {
  invoke(channel, ...args) {
    if (!INVOKE.has(channel)) throw new Error('Blocked channel: ' + channel);
    return ipcRenderer.invoke(channel, ...args);
  },
  on(channel, cb) {
    if (!EVENTS.has(channel)) throw new Error('Blocked event: ' + channel);
    ipcRenderer.on(channel, (_e, ...args) => cb(...args));
  },
  confirmClose() {
    ipcRenderer.send('win:close-confirmed');
  },
  pathForFile(file) {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
});
