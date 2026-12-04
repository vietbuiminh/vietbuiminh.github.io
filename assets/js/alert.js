// Collapsible alerts. An alert written with {: .alert .compact} shows only its
// heading until clicked: its content is wrapped in a native <details>, with the
// heading as the <summary> and the rest in one .alert-panel. Without JavaScript the
// alert simply shows in full.
{
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const alertToggles = new Map(); // <details> -> function(open: boolean)

    for (const box of document.querySelectorAll(".alert.compact")) {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        const panel = document.createElement("div");
        panel.className = "alert-panel";
        const heading = box.querySelector(":scope > :is(h1, h2, h3, h4, h5, h6)");
        if (heading) summary.append(heading);
        else summary.textContent = "Show more";
        panel.append(...box.childNodes);
        details.append(summary, panel);
        box.append(details);

        // Slide the panel down and back up. A <details> hides its content the moment it
        // closes, so closing plays the animation first and closes it when that finishes.
        // .closing turns the icon back to + straight away.
        let animation = null;
        const toggle = (opening) => {
            if (reduceMotion.matches) {
                details.open = opening;
                return;
            }
            const from = animation ? panel.getBoundingClientRect().height : opening ? 0 : null;
            animation?.cancel();
            details.open = true;
            details.classList.toggle("closing", !opening);
            const full = panel.getBoundingClientRect().height;
            panel.style.overflow = "hidden";
            animation = panel.animate(
                [{ height: `${from ?? full}px` }, { height: `${opening ? full : 0}px` }],
                { duration: opening ? 250 : 200, easing: opening ? "ease-out" : "ease-in" },
            );
            animation.onfinish = () => {
                animation = null;
                panel.style.overflow = "";
                if (!opening) {
                    details.open = false;
                    details.classList.remove("closing");
                }
            };
        };
        alertToggles.set(details, toggle);

        // Scroll shadows (main.css): mark whether the panel has more to scroll to above or below.
        const markMore = () => {
            panel.classList.toggle("more-above", panel.scrollTop > 1);
            panel.classList.toggle("more-below", panel.scrollTop + panel.clientHeight < panel.scrollHeight - 1);
        };
        panel.addEventListener("scroll", markMore, { passive: true });
        panel.addEventListener("load", markMore, true); // a lazy-loaded image makes the content taller
        new ResizeObserver(markMore).observe(panel); // opening, closing, a resized window

        const scrollToTop = () => {
            if (!box.classList.contains("hanging")) return;
            const offset = box.getBoundingClientRect().top;
            if (Math.abs(offset) < 1) return;
            window.scrollBy({ top: offset, behavior: reduceMotion.matches ? "auto" : "smooth" });
        };

        summary.addEventListener("click", (event) => {
            event.preventDefault(); // the toggle above opens and closes it instead
            const opening = !details.open || details.classList.contains("closing");
            toggle(opening);
            if (opening) scrollToTop();
        });
    }

    // An alert at the very top of the page content hangs from the top edge (.alert.hanging
    // in main.css). Layouts can print a date, breadcrumbs or a script before the content,
    // so skip those when looking for the first content, and lift the alert above them.
    {
        const main = document.querySelector("main");
        const firstContent = main && [...main.children].find((el) => !el.matches("tag, script, style, .breadcrumbs"));
        if (firstContent?.classList.contains("alert")) {
            firstContent.classList.add("hanging");
            main.prepend(firstContent);
        }
    }

    // A hanging alert opens over the page like a menu (see main.css), so it also closes
    // like one: on a click outside it, or with Escape.
    {
        const openHanging = () => document.querySelectorAll(".alert.hanging details[open]:not(.closing)");
        document.addEventListener("click", (event) => {
            for (const details of openHanging()) {
                if (!details.contains(event.target)) alertToggles.get(details)?.(false);
            }
        });
        document.addEventListener("keydown", (event) => {
            if (event.key !== "Escape") return;
            for (const details of openHanging()) {
                alertToggles.get(details)?.(false);
                details.querySelector("summary").focus();
            }
        });
    }
}
