const root = document.getElementById("preview");
const label = document.getElementById("label");

function apply(state) {
  const stage = state?.stage;
  const theme = state?.theme === "light" ? "light" : "dark";
  root.dataset.theme = theme;
  if (!stage) {
    root.hidden = true;
    root.dataset.stage = "";
    label.textContent = "";
    return;
  }
  root.hidden = false;
  root.dataset.stage = stage;
  label.textContent = stage === "confirm" ? "松手固定额度条" : "将额度条移到此处";
}

window.quotaApi?.onPreviewStage?.(apply);
