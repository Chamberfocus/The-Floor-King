/**
 * Capture the on-page print document and save it as a PDF file.
 * Browser-only — import from client components.
 */

const LETTER_PT = { w: 612, h: 792 };

export async function downloadPrintDoc(args: {
  fileName: string;
  selector?: string;
}): Promise<void> {
  const el = document.querySelector<HTMLElement>(
    args.selector ?? "[data-print-root]",
  );
  if (!el) {
    throw new Error("This document isn't on the page to download.");
  }

  const html2canvas = (await import("html2canvas")).default;
  const { jsPDF } = await import("jspdf");

  const prevClass = el.className;
  const prevStyle = el.getAttribute("style");
  el.classList.remove("hidden");
  el.style.position = "fixed";
  el.style.left = "-12000px";
  el.style.top = "0";
  el.style.width = "816px";
  el.style.maxWidth = "816px";
  el.style.display = "block";
  el.style.background = "#ffffff";
  el.style.color = "#111111";
  el.style.padding = "36px";
  el.style.zIndex = "-1";

  try {
    if (document.fonts?.ready) await document.fonts.ready;
    await waitForImages(el);
    const canvas = await html2canvas(el, {
      scale: 2,
      useCORS: true,
      backgroundColor: "#ffffff",
      logging: false,
      windowWidth: 816,
    });
    const img = canvas.toDataURL("image/png");
    const pdf = new jsPDF({ unit: "pt", format: "letter", compress: true });
    const imgW = LETTER_PT.w;
    const imgH = (canvas.height * imgW) / canvas.width;
    let remaining = imgH;
    let y = 0;
    pdf.addImage(img, "PNG", 0, y, imgW, imgH);
    remaining -= LETTER_PT.h;
    while (remaining > 8) {
      y -= LETTER_PT.h;
      pdf.addPage();
      pdf.addImage(img, "PNG", 0, y, imgW, imgH);
      remaining -= LETTER_PT.h;
    }
    const name = args.fileName.toLowerCase().endsWith(".pdf")
      ? args.fileName
      : `${args.fileName}.pdf`;
    pdf.save(name);
  } finally {
    el.className = prevClass;
    if (prevStyle == null) el.removeAttribute("style");
    else el.setAttribute("style", prevStyle);
  }
}

function waitForImages(root: HTMLElement): Promise<void> {
  const imgs = Array.from(root.querySelectorAll("img"));
  if (!imgs.length) return Promise.resolve();
  return Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          const done = () => resolve();
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
        }),
    ),
  ).then(() => undefined);
}
