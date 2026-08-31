const desktopGrid =
  document.getElementById(
    "desktopGrid"
  );

const count =
  document.getElementById(
    "count"
  );

async function loadDesktops() {
  try {
    const res =
      await fetch(
        "/api/desktops"
      );

    const desktops =
      await res.json();

    count.textContent =
      `${desktops.length} Online`;

    desktopGrid.innerHTML = "";

    if (!desktops.length) {
      desktopGrid.innerHTML = `
        <div class="col-span-full text-center text-slate-500 text-xl">
          No desktops online
        </div>
      `;
      return;
    }

    desktops.forEach((id) => {
      const card =
        document.createElement(
          "div"
        );

      card.className =
        "bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-lg";

      card.innerHTML = `
        <div class="aspect-video bg-black flex items-center justify-center">
          <img
            src="/preview/${id}.jpg"
            class="w-full h-full object-cover"
            onerror="this.style.display='none'"
          >
          <span class="text-slate-500">
            Live Preview
          </span>
        </div>

        <div class="p-4">
          <div class="font-bold text-lg">
            ${id}
          </div>

          <button
            class="mt-4 w-full bg-blue-600 hover:bg-blue-700 rounded-xl py-3"
            onclick="location.href='/desktop/${id}'"
          >
            Open Desktop
          </button>
        </div>
      `;

      desktopGrid.appendChild(
        card
      );
    });
  } catch (err) {
    console.error(err);

    desktopGrid.innerHTML = `
      <div class="col-span-full text-center text-red-500">
        Failed to load desktops
      </div>
    `;
  }
}

loadDesktops();

setInterval(
  loadDesktops,
  3000
);