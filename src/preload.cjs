"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("quotaApi", {
  get: () => ipcRenderer.invoke("quota:get"),
  getPresentation: () => ipcRenderer.invoke("strip:getPresentation"),
  onUpdate: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on("quota:update", handler);
    return () => ipcRenderer.removeListener("quota:update", handler);
  },
  onStripActive: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on("strip:active", handler);
    return () => ipcRenderer.removeListener("strip:active", handler);
  },
  onBackdrop: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on("popup:backdrop", handler);
    return () => ipcRenderer.removeListener("popup:backdrop", handler);
  },
  onPopupState: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on("popup:state", handler);
    return () => ipcRenderer.removeListener("popup:state", handler);
  },
  onPresentation: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on("strip:presentation", handler);
    return () => ipcRenderer.removeListener("strip:presentation", handler);
  },
  onPreviewStage: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on("preview:stage", handler);
    return () => ipcRenderer.removeListener("preview:stage", handler);
  },
  clickStrip: () => ipcRenderer.send("strip:click"),
  startDrag: (offset) => ipcRenderer.send("strip:dragStart", offset),
  closePopup: () => ipcRenderer.send("popup:close"),
  reportStripSize: (size) => ipcRenderer.send("strip:size", size),
  reportPopupSize: (size) => ipcRenderer.send("popup:size", size),
});
