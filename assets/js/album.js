// The photo grid (_includes/album.html): clicking a photo opens it full size in a
// <dialog>, with its caption and date. The arrows, the arrow keys or a swipe go to the
// photo before or after; Escape, the X or a click beside the photo closes it.
// Without JavaScript each photo links to its full-size file.
{
    const links = [...document.querySelectorAll(".album-photo")];
    if (links.length) {
        const viewer = document.createElement("dialog");
        viewer.className = "album-viewer";
        viewer.innerHTML = `
            <img alt="">
            <p class="album-caption"></p>
            <button type="button" class="album-close" aria-label="Close">&times;</button>
            <button type="button" class="album-prev" aria-label="Previous photo">&lsaquo;</button>
            <button type="button" class="album-next" aria-label="Next photo">&rsaquo;</button>`;
        links[0].closest(".album").append(viewer);
        const photo = viewer.querySelector("img");
        const caption = viewer.querySelector(".album-caption");
        if (links.length === 1) viewer.classList.add("single");

        let index = 0;
        const show = (i) => {
            index = (i + links.length) % links.length;
            const link = links[index];
            photo.src = link.href;
            photo.alt = link.querySelector("img").alt;
            // the day it was taken, where it was taken: "2026-12-27T18:05:00-07:00" shows as
            // "Dec 27, 2026" whatever the reader's time zone
            const [year, month, date] = (link.dataset.date ?? "").split("T")[0].split("-").map(Number);
            const day = year && month && date
                ? new Date(Date.UTC(year, month - 1, date)).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
                : "";
            caption.textContent = [link.dataset.caption, day].filter(Boolean).join(" · ");
        };

        links.forEach((link, i) => link.addEventListener("click", (event) => {
            event.preventDefault();
            show(i);
            viewer.showModal();
        }));
        viewer.querySelector(".album-close").addEventListener("click", () => viewer.close());
        viewer.querySelector(".album-prev").addEventListener("click", () => show(index - 1));
        viewer.querySelector(".album-next").addEventListener("click", () => show(index + 1));
        viewer.addEventListener("click", (event) => {
            if (event.target === viewer) viewer.close(); // the dark space around the photo
        });
        viewer.addEventListener("keydown", (event) => {
            if (event.key === "ArrowLeft") show(index - 1);
            if (event.key === "ArrowRight") show(index + 1);
        });

        // a sideways swipe of 50px or more
        let startX = null;
        photo.addEventListener("pointerdown", (event) => (startX = event.clientX));
        photo.addEventListener("pointerup", (event) => {
            const distance = startX === null ? 0 : event.clientX - startX;
            startX = null;
            if (Math.abs(distance) >= 50) show(index + (distance < 0 ? 1 : -1));
        });
        photo.addEventListener("dragstart", (event) => event.preventDefault()); // so a mouse can swipe too
    }
}
