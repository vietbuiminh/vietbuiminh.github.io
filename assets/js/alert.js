// Collapsible alerts. An alert written with {: .alert .compact} shows only its
// heading until clicked: its content is wrapped in a native <details>, with the
// heading as the <summary>. Without JavaScript the alert simply shows in full.
for (const box of document.querySelectorAll(".alert.compact")) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const heading = box.querySelector(":scope > :is(h1, h2, h3, h4, h5, h6)");
    if (heading) summary.append(heading);
    else summary.textContent = "Show more";
    details.append(summary, ...box.childNodes);
    box.append(details);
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
