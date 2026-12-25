import { describe, expect, it } from "vitest";
import { webInstallGate } from "../src/web-install";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const PIXEL = "Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const d = (ua: string, o: Partial<Parameters<typeof webInstallGate>[0]> = {}) => ({ ua, platform: /Mac/.test(ua) ? "MacIntel" : "Linux", touch: 0, standalone: false, lang: "en-US", ...o });

describe("web install gate", () => {
  it("runs the app once it is on the Home Screen", () => {
    expect(webInstallGate(d(IPHONE, { standalone: true }))).toBeNull();
  });
  it("shows an iPhone in Safari the steps, never the app", () => {
    const g = webInstallGate(d(IPHONE))!;
    expect(g.kind).toBe("ios");
    expect(g.html).toContain("Add to Home Screen");
    expect(g.html.match(/<li>/g)).toHaveLength(4);
    expect(g.html).toContain("Open as Web App"); // off, the icon only opens Safari
  });
  it("uses the words of the iPhone in front of the reader: Latin America's or Spain's", () => {
    const at = (lang: string) => webInstallGate(d(IPHONE, { lang }))!.html;
    for (const w of ["Compartir", "Ver más", "Agregar a Inicio", "Abrir como app web", ">Agregar<"]) expect(at("es-EC")).toContain(w);
    expect(at("es-ES")).toContain("Añadir a pantalla de inicio"); expect(at("es-ES")).not.toMatch(/[Aa]greg|ícono/);
  });
  it("knows an iPad that calls itself a Mac by its touch screen", () => {
    expect(webInstallGate(d(IPAD, { touch: 5 }))!.kind).toBe("ios");
    expect(webInstallGate(d(IPAD))!.kind).toBe("desktop");
    expect(webInstallGate(d(IPAD, { touch: 5 }))!.html).toContain("wi-pad"); expect(webInstallGate(d(IPHONE))!.html).not.toContain("wi-pad"); // Share is in an iPad's bar, and behind the dots on an iPhone
  });
  it("sends Android to the APK and speaks Spanish", () => {
    const g = webInstallGate(d(PIXEL, { lang: "es-MX" }))!;
    expect(g.kind).toBe("android");
    expect(g.html).toContain("Vicaria-Android.apk");
    expect(g.html).toContain("Descargar para Android");
  });
});
