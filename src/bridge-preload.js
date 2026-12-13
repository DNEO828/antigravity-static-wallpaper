'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('agwBridge', {
    loadStudio: () => ipcRenderer.invoke('agw:load-studio'),
    pickMedia: (kind) => ipcRenderer.invoke('agw:pick-media', kind),
    readApprovedMedia: (approvedId) => ipcRenderer.invoke('agw:read-approved-media', approvedId),
    saveTheme: (payload) => ipcRenderer.invoke('agw:save-theme', payload),
    readMedia: (fileName) => ipcRenderer.invoke('agw:read-media', fileName),
    getStatus: () => ipcRenderer.invoke('agw:get-status')
});
