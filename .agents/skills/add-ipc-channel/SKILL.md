---
name: add-ipc-channel
description: Add or change a main/renderer IPC capability in the Electron app. Use whenever renderer code needs filesystem, OS, network, dialog or other privileged access, or when editing ipc.ts, the preload bridge or registerIpcHandlers.
---

# Add an IPC channel

The renderer has no Node access. First check whether an existing channel in
`src/shared/src/ipc.ts` already covers the need: folder sync and three-way
merge were both built without new channels.

Work in this order:

1. **Contract**, `src/shared/src/ipc.ts`: add the id to `IpcChannel`
   (`area.verb`), add request/response interfaces, and extend `AwapiApi`.
2. **Service**, `src/desktop/src/main/services/`: put the logic in an injectable
   service with no `electron` import, taking its dependencies through the
   constructor. A new service also goes in `Services` and `createServices` in
   `index.ts`.
3. **Handler**, `registerIpcHandlers` in `services/index.ts`:
   - request/response: `ipcMain.handle(IpcChannel.X, (_e, req) => wrap(() => ...))`.
     `wrap` carries error codes across to the renderer.
   - fire-and-forget: `ipcMain.on`.
4. **Preload**, `src/desktop/src/preload/index.ts`: add a typed method using
   `ipcRenderer.invoke`. For main-to-renderer events, return an unsubscribe
   function, as `onScanProgress` does. Never expose `ipcRenderer` itself.
5. **Renderer**: call `window.awapi.<area>.<method>`.

## Safety

- Treat every request as untrusted. Validate it in the main process.
- Keep channels narrow: no generic "run this" or "call any method" channel.
- Do not weaken `contextIsolation`, `sandbox`, `nodeIntegration` or the Content
  Security Policy to make something work. Ask the user instead.

## Tests and docs

- Test the service next to its source, using `memfs` for filesystem work.
- `registerIpcHandlers.test.ts` checks that every channel is registered. Only
  push-only and `ipcMain.on` channels belong in its exclusion list.
- Update fake `AwapiApi` objects in renderer tests if typecheck reports them.
- Describe the channel in `docs/architecture.md`.
- Finish with the `quality-check` skill.
