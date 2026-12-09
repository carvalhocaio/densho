(() => {
  const MODAL_ID = "mermaid-zoom-modal";
  let activeObserver = null;

  function getMermaidSvg(container) {
    if (container.shadowRoot) {
      const shadowSvg = container.shadowRoot.querySelector("svg");
      if (shadowSvg) return shadowSvg;
    }
    return container.querySelector("svg");
  }

  function ensureModal() {
    let modal = document.getElementById(MODAL_ID);
    if (modal) return modal;

    modal = document.createElement("div");
    modal.id = MODAL_ID;
    modal.className = "mermaid-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", "Visualização ampliada do diagrama");
    modal.hidden = true;

    const card = document.createElement("div");
    card.className = "mermaid-modal-content";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "mermaid-modal-close";
    closeBtn.textContent = "✕ Fechar";
    closeBtn.setAttribute("aria-label", "Fechar diagrama ampliado");

    const stage = document.createElement("div");
    stage.className = "mermaid-modal-stage";

    card.appendChild(closeBtn);
    card.appendChild(stage);
    modal.appendChild(card);
    document.body.appendChild(modal);

    function closeModal() {
      modal.hidden = true;
      modal.classList.remove("is-open");
      stage.replaceChildren();
      document.body.style.overflow = "";
    }

    closeBtn.addEventListener("click", closeModal);
    modal.addEventListener("click", (event) => {
      if (event.target === modal) closeModal();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !modal.hidden) closeModal();
    });

    modal._openWithSvg = (svg) => {
      const clone = svg.cloneNode(true);
      if (!clone.getAttribute("viewBox")) {
        const rect = svg.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          clone.setAttribute("viewBox", `0 0 ${rect.width} ${rect.height}`);
        }
      }
      clone.removeAttribute("width");
      clone.removeAttribute("height");
      clone.style.maxWidth = "none";
      clone.style.width = "";
      clone.style.height = "";
      clone.setAttribute("preserveAspectRatio", "xMidYMid meet");

      stage.replaceChildren(clone);
      modal.hidden = false;
      modal.classList.add("is-open");
      document.body.style.overflow = "hidden";
      closeBtn.focus();
    };

    return modal;
  }

  function enhanceMermaidElement(el) {
    if (el.dataset.mermaidZoomEnhanced === "true") return;

    const svg = getMermaidSvg(el);
    if (!svg) return;

    el.dataset.mermaidZoomEnhanced = "true";

    let wrapper = el.parentElement;
    if (!wrapper || !wrapper.classList.contains("mermaid-wrapper")) {
      wrapper = document.createElement("div");
      wrapper.className = "mermaid-wrapper";
      el.parentNode.insertBefore(wrapper, el);
      wrapper.appendChild(el);
    }

    if (wrapper.querySelector(".mermaid-expand-btn")) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mermaid-expand-btn";
    btn.textContent = "⤢ Expandir";
    btn.setAttribute("aria-label", "Expandir diagrama");
    btn.addEventListener("click", () => {
      const currentSvg = getMermaidSvg(el);
      if (!currentSvg) return;
      ensureModal()._openWithSvg(currentSvg);
    });

    wrapper.appendChild(btn);
  }

  function scanMermaidDiagrams() {
    document.querySelectorAll(".mermaid").forEach(enhanceMermaidElement);
  }

  function observeMermaidRenders() {
    if (activeObserver) {
      activeObserver.disconnect();
      activeObserver = null;
    }

    scanMermaidDiagrams();

    const target = document.querySelector(".md-content") || document.body;
    if (!target) return;

    activeObserver = new MutationObserver(() => {
      scanMermaidDiagrams();
    });
    activeObserver.observe(target, { childList: true, subtree: true });
  }

  if (typeof document$ !== "undefined" && document$.subscribe) {
    document$.subscribe(observeMermaidRenders);
  } else {
    document.addEventListener("DOMContentLoaded", observeMermaidRenders);
  }
})();
