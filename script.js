(() => {
  const root = document.documentElement;
  const themeBtn = document.getElementById("theme-toggle-btn");
  const filterBtns = document.querySelectorAll(".filter-btn");
  const workCards = document.querySelectorAll(".work-card");
  const contactForm = document.getElementById("contact-form");
  const formFeedback = document.getElementById("form-feedback");

  // Theme initialization
  const savedTheme = localStorage.getItem("theme");
  if (savedTheme === "dark") {
    root.setAttribute("data-theme", "dark");
    if (themeBtn) themeBtn.textContent = "라이트 모드";
  }

  themeBtn?.addEventListener("click", () => {
    const isDark = root.getAttribute("data-theme") === "dark";
    if (isDark) {
      root.removeAttribute("data-theme");
      localStorage.setItem("theme", "light");
      themeBtn.textContent = "다크 모드";
    } else {
      root.setAttribute("data-theme", "dark");
      localStorage.setItem("theme", "dark");
      themeBtn.textContent = "라이트 모드";
    }
  });

  // Category filter
  filterBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-filter");

      filterBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");

      workCards.forEach((card) => {
        const category = card.getAttribute("data-category");
        if (target === "all" || category === target) {
          card.classList.remove("hidden");
        } else {
          card.classList.add("hidden");
        }
      });
    });
  });

  // Demo form submission
  contactForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    const formData = new FormData(contactForm);
    const name = String(formData.get("name") || "").trim();

    if (formFeedback) {
      formFeedback.textContent = `${name || "방문자"}님, 샘플 전송이 정상적으로 동작했습니다. (클라이언트 데모)`;
      formFeedback.classList.add("visible");
    }

    contactForm.reset();
  });
})();
