"""Mesin ekspor InCAD: model desain (hasil engine.js) -> blueprint + file produksi.

Masukan : <job>/model.json  (dibuat server dari editor; satuan mm)
Keluaran: <job>/
  blueprint.{dxf,dwg,pdf,svg,png}   gambar kerja 3 pandangan (depan/samping/atas) + dimensi + daftar potong  [CadCraft]
  panels.{dxf,pdf,png}              lembar potong papan (outline flat tiap papan unik)                     [CadCraft]
  parts/<id>.dxf                    DXF per papan untuk CNC                                                 [CadCraft]
  cutlist.csv                       daftar potong
  model.step / model.glb            solid 3D presisi untuk SolidWorks/Blender                               [build123d]
  result.json                       ringkasan + daftar file + peringatan

Koordinat InCAD: x = panjang (kiri-kanan), y = tinggi (0 = lantai), z = dalam (depan +z). Pusat furnitur di x=0, z=0.
Dijalankan server sebagai proses terpisah: engine/.venv/bin/python engine/export.py <job_dir>
"""
import csv, json, math, os, re, subprocess, sys, time, traceback

ROOT = os.path.dirname(os.path.abspath(__file__))
CLI = os.path.join(ROOT, ".tools", "cadcraft-cli")
JOB = sys.argv[1]
M = json.load(open(os.path.join(JOB, "model.json")))
warnings, files = [], []
T0 = time.time()


def fmt(v):
    return f"{v:.2f}".rstrip("0").rstrip(".")


def safe(s, n=60):
    """teks untuk perintah CadCraft: tanpa karakter kontrol, satu baris"""
    s = re.sub(r"[\r\n\t]+", " ", str(s)).strip()
    return s[:n]


def slug(s):
    return re.sub(r"[^a-zA-Z0-9]+", "-", s).strip("-").lower()[:40] or "bagian"


# ---------------------------------------------------------------- data bagian
parts = [p for p in M["parts"] if p.get("instances")]
inst = [(p, i) for p in parts for i in p["instances"]]
if not inst:
    raise SystemExit("model kosong")


def bbox(p, i):
    s, c = i["size"], i["pos"]
    return {k: (c[k] - s[k] / 2, c[k] + s[k] / 2) for k in "xyz"}


ALL = [bbox(p, i) for p, i in inst]
X0, X1 = min(b["x"][0] for b in ALL), max(b["x"][1] for b in ALL)
Y0, Y1 = 0.0, max(b["y"][1] for b in ALL)
Z0, Z1 = min(b["z"][0] for b in ALL), max(b["z"][1] for b in ALL)
W, H, D = X1 - X0, Y1 - Y0, Z1 - Z0


def panel_dims(p, i):
    """papan: (panjang, lebar, tebal) dari 3 ukuran, tebal = ukuran terkecil"""
    a = sorted([i["size"]["x"], i["size"]["y"], i["size"]["z"]], reverse=True)
    return a[0], a[1], a[2]


# ---------------------------------------------------------------- CadCraft helpers
# warna untuk kertas putih (SVG/PDF): garis hitam, dimensi biru, tersembunyi abu, lantai/sumbu merah
LAYERS = [("PROFILE", 7, None), ("HIDDEN", 8, "DASHED"), ("DIM", 5, None), ("TEXT", 7, None),
          ("CENTER", 1, "DASHED"), ("FRAME", 7, None)]


def layer_defs(dimscale):
    out = [f"DIMSCALE {fmt(dimscale)}"]
    for name, col, lt in LAYERS:
        s = f"-LAYER M {name} C {col} {name} "
        if lt:
            s += f"L {lt} {name} "
        out.append(s)
    return out


def run_cad(lines, base, exports):
    fixed = []
    for ln in lines:
        fixed.append(ln)
        if ln.startswith(("TEXT ", "LINE ")) or (ln.startswith("PLINE ") and not ln.endswith(" C")):
            fixed.append("")  # TEXT/LINE/PLINE terbuka terus meminta titik sampai baris kosong
    scr = base + ".scr"
    open(scr, "w").write("\n".join(fixed) + "\n")
    r = subprocess.run([CLI, "run", "--metric", "--cmd", 'linetype {"load":"DASHED"}', "--script-file", scr, "--save", base + ".dxf"],
                       capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise RuntimeError(f"CadCraft gagal ({os.path.basename(base)}): {r.stderr[-600:]}")
    for ext in exports:
        r = subprocess.run([CLI, "convert", base + ".dxf", f"{base}.{ext}"], capture_output=True, text=True, timeout=120)
        if r.returncode == 0 and ext == "svg":  # garis CadCraft tipis sekali di layar: tebalkan
            f = f"{base}.svg"; t = open(f).read()
            t = re.sub(r'stroke-width="([0-9.]+)"', lambda m: f'stroke-width="{float(m.group(1)) * 1.8:.3f}"', t)
            open(f, "w").write(t)
        if r.returncode != 0:
            warnings.append(f"konversi {os.path.basename(base)}.{ext} gagal: {r.stderr[-200:]}")
    os.remove(scr)


def rect(L, x0, y0, x1, y1, layer="PROFILE"):
    L += [f"-LAYER S {layer} ", f"RECTANG {fmt(min(x0, x1))},{fmt(min(y0, y1))} {fmt(max(x0, x1))},{fmt(max(y0, y1))}"]


def poly(L, pts, layer="PROFILE", closed=True):
    L += [f"-LAYER S {layer} ", "PLINE " + " ".join(f"{fmt(x)},{fmt(y)}" for x, y in pts) + (" C" if closed else "")]


def ellipse(L, cx, cy, rx, ry, layer="PROFILE"):
    if abs(rx - ry) < 0.5:
        L += [f"-LAYER S {layer} ", f"CIRCLE {fmt(cx)},{fmt(cy)} {fmt(rx)}"]
    else:
        n = 96
        poly(L, [(cx + rx * math.cos(2 * math.pi * k / n), cy + ry * math.sin(2 * math.pi * k / n)) for k in range(n)], layer)


def dim(L, a, b, at):
    L += ["-LAYER S DIM ", f"DIMLINEAR {fmt(a[0])},{fmt(a[1])} {fmt(b[0])},{fmt(b[1])} {fmt(at[0])},{fmt(at[1])}"]


def text(L, x, y, h, s, layer="TEXT"):
    L += [f"-LAYER S {layer} ", f"TEXT {fmt(x)},{fmt(y)} {fmt(h)} 0 {safe(s, 140)}"]


# ---------------------------------------------------------------- proyeksi bagian ke pandangan
# view: "front" (u=x, v=y), "side" dari kanan (u=-z ... pakai u=z dibalik), "top" (u=x, v=-z: depan di bawah)
def project(L, view, p, i, ox, oy, lay="PROFILE"):
    s, c = i["size"], i["pos"]
    shape, kind, axis = p.get("shape"), p["kind"], p.get("axis")
    if view == "front":
        uk, vk, du, dv = "x", "y", 1, 1
    elif view == "side":
        uk, vk, du, dv = "z", "y", -1, 1   # dilihat dari kanan: depan (+z) di kiri
    else:
        uk, vk, du, dv = "x", "z", 1, -1   # dari atas: depan (+z) di bawah
    cu, cv = ox + du * c[uk], oy + dv * c[vk]
    su, sv = s[uk], s[vk]
    depth_k = ({"x", "y", "z"} - {uk, vk}).pop()
    # papan oval/bulat: oval kalau dilihat tegak lurus permukaannya, persegi kalau dari samping
    if kind == "panel" and shape in ("ellipse", "round"):
        thin = min(s, key=lambda k: s[k])
        if thin == depth_k:
            return ellipse(L, cu, cv, su / 2, sv / 2, lay)
        return rect(L, cu - su / 2, cv - sv / 2, cu + su / 2, cv + sv / 2, lay)
    if kind == "bar" and shape in ("round", "spiral"):
        if axis == depth_k:  # dilihat dari ujung: lingkaran
            ellipse(L, cu, cv, su / 2, sv / 2, lay)
            if shape == "spiral":
                tube = p["material"].get("p", 16)
                ellipse(L, cu, cv, su / 2 - tube, sv / 2 - tube, "HIDDEN")
            return
        if shape == "round":
            return rect(L, cu - su / 2, cv - sv / 2, cu + su / 2, cv + sv / 2, lay)
        # spiral dari samping: proyeksi heliks (garis sinus) + garis sumbu
        tube = p["material"].get("p", 16)
        turns = float(p.get("turns") or 4)
        along_u = axis == uk
        Ln = su if along_u else sv
        R = (sv if along_u else su) / 2 - tube / 2
        n = max(48, int(turns * 36))
        pts = []
        for k in range(n + 1):
            t = k / n
            a, r = (t - 0.5) * (Ln - tube), R * math.sin(t * turns * 2 * math.pi)
            pts.append((cu + a, cv + r) if along_u else (cu + r, cv + a))
        poly(L, pts, lay, closed=False)
        if along_u:
            L += ["-LAYER S CENTER ", f"LINE {fmt(cu - Ln / 2)},{fmt(cv)} {fmt(cu + Ln / 2)},{fmt(cv)}"]
        else:
            L += ["-LAYER S CENTER ", f"LINE {fmt(cu)},{fmt(cv - Ln / 2)} {fmt(cu)},{fmt(cv + Ln / 2)}"]
        # pelat ujung
        for e in (-1, 1):
            if along_u:
                rect(L, cu + e * (Ln / 2) - (6 if e > 0 else 0), cv - R - tube / 2, cu + e * (Ln / 2) + (0 if e > 0 else 6), cv + R + tube / 2, lay)
            else:
                rect(L, cu - R - tube / 2, cv + e * (Ln / 2) - (6 if e > 0 else 0), cu + R + tube / 2, cv + e * (Ln / 2) + (0 if e > 0 else 6), lay)
        return
    rect(L, cu - su / 2, cv - sv / 2, cu + su / 2, cv + sv / 2, lay)


def hidden_from_top(p, i):
    """tersembunyi di tampak atas kalau tertutup papan tidak tembus pandang di atasnya"""
    b = bbox(p, i)
    for q, j in inst:
        if q["kind"] != "panel" or q["finish"].get("opacity") is not None or (q is p and j is i):
            continue
        c = bbox(q, j)
        if c["y"][0] >= b["y"][1] - 1 and c["x"][0] <= b["x"][0] + 1 and c["x"][1] >= b["x"][1] - 1 and c["z"][0] <= b["z"][0] + 1 and c["z"][1] >= b["z"][1] - 1:
            return True
    return False


# ---------------------------------------------------------------- daftar potong
rows = []
for p in parts:
    m = p["material"]
    n = len(p["instances"])
    i0 = p["instances"][0]
    if p["kind"] == "panel":
        l, w, t = panel_dims(p, i0)
        shape = {"ellipse": "oval", "round": "bulat"}.get(p.get("shape"), "persegi")
        rows.append({"id": p["id"], "part": p["name"], "qty": n, "material": m["name"], "shape": shape,
                     "length_mm": round(l), "width_mm": round(w), "thickness_mm": round(t, 1), "bar_length_mm": "",
                     "finish": p["finish"]["name"]})
    else:
        ln = p.get("devLength") or i0["size"][p.get("axis") or "y"]
        shape = {"spiral": f"spiral {fmt(float(p.get('turns') or 0))} putaran, lilitan Ø{fmt(float(p.get('coil') or 0))}", "round": "pipa bulat"}.get(p.get("shape"), "batang")
        rows.append({"id": p["id"], "part": p["name"], "qty": n, "material": m["name"], "shape": shape,
                     "length_mm": "", "width_mm": "", "thickness_mm": "", "bar_length_mm": round(ln),
                     "finish": p["finish"]["name"]})
with open(os.path.join(JOB, "cutlist.csv"), "w", newline="") as f:
    wr = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
    wr.writeheader(); wr.writerows(rows)
files.append("cutlist.csv")

def build_2d():
    """gambar kerja + lembar potong (CadCraft). Cepat: dijalankan duluan supaya blueprint segera tampil."""
    global files
    # ---------------------------------------------------------------- 1) BLUEPRINT (3 pandangan)
    S = max(W, H, D)
    gap = max(300.0, S * 0.32)
    ts = max(14.0, S / 34)                    # tinggi teks
    A = layer_defs(max(3.0, S / 80))
    fx, fy = -X0, 0.0                        # pandangan depan: kiri-bawah di (0,0)
    sx, sy = W + gap + Z1, 0.0               # pandangan samping (kanan)
    tx, ty = -X0, H + gap + Z1               # pandangan atas (di atas pandangan depan)
    for view, ox, oy in (("front", fx, fy), ("side", sx, sy), ("top", tx, ty)):
        for p, i in inst:
            project(A, view, p, i, ox, oy, "HIDDEN" if view == "top" and hidden_from_top(p, i) else "PROFILE")
    # garis lantai di bawah tampak depan & samping saja
    gy = -max(10.0, S * 0.012)   # sedikit di bawah lantai supaya tidak menimpa tepi bawah kaki
    for a0, a1 in ((-gap * 0.1, W + gap * 0.1), (W + gap * 0.9, W + gap + D + gap * 0.1)):
        A += ["-LAYER S CENTER ", f"LINE {fmt(a0)},{fmt(gy)} {fmt(a1)},{fmt(gy)}"]
    # dimensi utama
    # lebar & dalam diukur di atas pandangan (garis bantu pendek, tidak membentuk kotak), tinggi di kiri
    dim(A, (0, H), (W, H), (W / 2, H + gap * 0.3))
    dim(A, (0, 0), (0, H), (-gap * 0.35, H / 2))
    dim(A, (W + gap, H), (W + gap + D, H), (W + gap + D / 2, H + gap * 0.3))
    dim(A, (0, ty - Z1), (0, ty - Z0), (-gap * 0.35, ty - (Z0 + Z1) / 2))
    # jarak antar kaki (bagian batang dengan salinan terbanyak) di tampak atas
    legs = max([p for p in parts if p["kind"] == "bar" and len(p["instances"]) >= 2] or [None], key=lambda p: len(p["instances"]) if p else 0)
    if legs:
        xs = sorted({round(i["pos"]["x"]) for i in legs["instances"]}); zs = sorted({round(i["pos"]["z"]) for i in legs["instances"]})
        if len(xs) >= 2:
            y0 = ty - zs[0]
            dim(A, (tx + xs[0], y0), (tx + xs[-1], y0), ((xs[0] + xs[-1]) / 2 + tx, ty - Z1 - gap * 0.3))
        if len(zs) >= 2:
            x0 = tx + xs[-1]
            dim(A, (x0, ty - zs[0]), (x0, ty - zs[-1]), (tx + X1 + gap * 0.3, ty - (zs[0] + zs[-1]) / 2))
    # label pandangan
    text(A, 0, -gap * 0.3, ts, "TAMPAK DEPAN")
    text(A, W + gap, -gap * 0.3, ts, "TAMPAK SAMPING (kanan)")
    text(A, 0, H + gap + D + ts * 1.2, ts, "TAMPAK ATAS")
    if legs and len(xs) >= 2:
        text(A, tx + (xs[0] + xs[-1]) / 2 - ts * 3, ty - Z1 - gap * 0.3 - ts * 1.7, ts * 0.7, "jarak as kaki")
    # kop + daftar potong DI BAWAH gambar (lembar lebih tegak, enak dibaca di layar)
    SW = W + gap + D                              # lebar area gambar
    th = ts * 0.75                                # tinggi teks tabel
    kx, ky = 0.0, -gap * 0.75 - ts
    text(A, kx, ky, ts * 1.25, (M.get("name") or "Desain InCAD").upper()[:60])
    text(A, kx, ky - ts * 1.9, th, f"Klien: {M.get('client') or '-'}  |  Ukuran luar {round(W)} x {round(D)} x {round(H)} mm  |  {len(inst)} bagian")
    text(A, kx, ky - ts * 1.9 - th * 1.7, th, f"Satuan mm | tanpa skala | proyeksi sudut ketiga | {time.strftime('%d-%m-%Y')} | InCAD + CadCraft 0.21.0")
    cy = ky - ts * 1.9 - th * 5
    head = ["ID", "BAGIAN", "QTY", "MATERIAL", "UKURAN (mm)"]
    cells = []
    for r in rows:
        size = f"{r['length_mm']} x {r['width_mm']} x {r['thickness_mm']}" if r["length_mm"] != "" else f"L {r['bar_length_mm']}"
        cells.append([r["id"][:12], r["part"][:24], f"x{r['qty']}", r["material"].split(" (")[0][:30].replace(",", "."),
                      f"{size} {'' if r['shape'] in ('persegi', 'batang') else r['shape']}".strip()])
    # lebar kolom dari teks terpanjang (huruf CadCraft kira-kira 0,95 x tinggi teks per karakter)
    cols, x = [], 0.0
    for c in range(5):
        cols.append(x)
        x += max(len(head[c]), *(len(row[c]) for row in cells)) * th * 0.95 + th * 1.6
    for cx, val in zip(cols, head):
        text(A, kx + cx, cy, th, val)
    for r_i, row in enumerate(cells):
        for cx, val in zip(cols, row):
            text(A, kx + cx, cy - (r_i + 1) * th * 1.8, th, val)
    bot = cy - (len(rows) + 1) * th * 1.8 - th * 0.6
    text(A, kx, bot, th * 0.85, "Garis putus abu = tersembunyi | garis merah = lantai/sumbu | panjang batang spiral = panjang bentangan")
    # garis kop + bingkai lembar
    SW = max(SW, x + gap * 0.1)                   # lembar melebar kalau tabel lebih lebar dari gambar
    A += ["-LAYER S FRAME ", f"LINE {fmt(-gap * 0.6)},{fmt(cy + th * 1.6)} {fmt(SW + gap * 0.6)},{fmt(cy + th * 1.6)}"]
    A += ["-LAYER S FRAME ", f"LINE {fmt(-gap * 0.6)},{fmt(ky + ts * 2)} {fmt(SW + gap * 0.6)},{fmt(ky + ts * 2)}"]
    rect(A, -gap * 0.6, bot - th * 2.2, SW + gap * 0.6, H + gap + D + ts * 3, "FRAME")
    run_cad(A, os.path.join(JOB, "blueprint"), ("dwg", "pdf", "svg"))
    files += [f"blueprint.{e}" for e in ("dxf", "dwg", "pdf", "svg")]

    # ---------------------------------------------------------------- 2) LEMBAR POTONG (nesting) + DXF per papan
    os.makedirs(os.path.join(JOB, "parts"), exist_ok=True)
    panels = [p for p in parts if p["kind"] == "panel"]
    for p in panels:  # DXF satu papan (outline + ukuran) untuk CNC
        l, w, t = panel_dims(p, p["instances"][0])
        one = layer_defs(max(1.0, l / 300))
        if p.get("shape") in ("ellipse", "round"):
            ellipse(one, l / 2, w / 2, l / 2, w / 2)
        else:
            rect(one, 0, 0, l, w)
        dim(one, (0, 0), (l, 0), (l / 2, -max(40, l * 0.06)))
        dim(one, (0, 0), (0, w), (-max(40, l * 0.06), w / 2))
        th = max(12.0, min(40.0, l / 25))
        text(one, 0, w + th * 0.8, th, f"{p['id']} {p['name']} - {round(l)}x{round(w)}x{fmt(t)} - {p['material']['name']} x{len(p['instances'])}")
        run_cad(one, os.path.join(JOB, "parts", slug(p["id"])), ())
        files.append(f"parts/{slug(p['id'])}.dxf")
    if panels:
        sheets = nest(panels)
        draw_sheets(sheets)
        files += ["panels.dxf", "panels.pdf", "panels.svg"]


KERF, EDGE = 4.0, 10.0   # tebal mata gergaji + sisa tepi lembaran (mm)


def nest(panels):
    """Susun papan ke lembar stok per material (rak/shelf first-fit decreasing, boleh diputar 90°).
    Hasil: daftar lembar {material, size, items:[{id,name,x,y,l,w,shape}]}."""
    by_mat = {}
    for p in panels:
        m = p["material"]
        sw, sh = (m.get("sheet") or [2440, 1220])
        for i in p["instances"]:
            l, w, _ = panel_dims(p, i)
            by_mat.setdefault(m["name"], {"size": (float(sw), float(sh)), "items": []})["items"].append(
                {"id": p["id"], "name": p["name"], "l": l, "w": w, "shape": p.get("shape")})
    out = []
    for mname, g in by_mat.items():
        SWd, SHt = g["size"][0] - 2 * EDGE, g["size"][1] - 2 * EDGE
        items = sorted(g["items"], key=lambda it: (max(it["l"], it["w"]), min(it["l"], it["w"])), reverse=True)
        sheets = []  # tiap lembar: {"shelves":[{"y","h","x"}], "items":[]}
        for it in items:
            placed = False
            # orientasi: memanjang searah panjang lembar dulu
            ori = [(max(it["l"], it["w"]), min(it["l"], it["w"])), (min(it["l"], it["w"]), max(it["l"], it["w"]))]
            ori = [o for o in ori if o[0] <= SWd + 0.5 and o[1] <= SHt + 0.5]
            if not ori:
                warnings.append(f"{it['name']} {round(it['l'])}x{round(it['w'])} lebih besar dari lembar {mname} {round(g['size'][0])}x{round(g['size'][1])}: perlu sambungan")
                sheets.append({"shelves": [], "items": [{**it, "x": 0, "y": 0, "pl": it["l"], "pw": it["w"], "over": True}]})
                continue
            for sh in sheets:
                best = None
                for f in sh["shelves"]:  # rak yang ada: pilih yang sisa tingginya paling pas
                    for (a, b) in ori:
                        if f["x"] + a <= SWd + 0.5 and b <= f["h"] + 0.5 and (best is None or f["h"] - b < best[0]):
                            best = (f["h"] - b, f, a, b)
                if best:
                    _, f, a, b = best
                    sh["items"].append({**it, "x": f["x"], "y": f["y"], "pl": a, "pw": b}); f["x"] += a + KERF; placed = True; break
                top = sum(f["h"] + KERF for f in sh["shelves"])
                for (a, b) in ori:  # rak baru di lembar ini
                    if top + b <= SHt + 0.5:
                        f = {"y": top, "h": b, "x": a + KERF}; sh["shelves"].append(f)
                        sh["items"].append({**it, "x": 0, "y": top, "pl": a, "pw": b}); placed = True; break
                if placed:
                    break
            if not placed:
                a, b = ori[0]
                sheets.append({"shelves": [{"y": 0, "h": b, "x": a + KERF}], "items": [{**it, "x": 0, "y": 0, "pl": a, "pw": b}]})
        for k, sh in enumerate(sheets):
            used = sum(it["pl"] * it["pw"] for it in sh["items"] if not it.get("over"))
            out.append({"material": mname, "size": g["size"], "n": k + 1, "of": len(sheets), "items": sh["items"],
                        "usage": used / (g["size"][0] * g["size"][1])})
    return out


def draw_sheets(sheets):
    big = max(max(s["size"]) for s in sheets)
    th = big / 42
    L = layer_defs(max(2.0, big / 260))
    summary = {}
    cols = 1 if len(sheets) == 1 else 2   # 2 kolom supaya lembar tidak memanjang ke samping
    cw = max(s["size"][0] for s in sheets) + big * 0.14
    rh = max(s["size"][1] for s in sheets) + th * 4.5
    for k, s in enumerate(sheets):
        sw, sh = s["size"]
        x, y0 = (k % cols) * cw, -(k // cols) * rh
        rect(L, x, y0, x + sw, y0 + sh, "FRAME")
        text(L, x, y0 + sh + th * 0.8, th, f"{s['material']}  {s['n']}/{s['of']}  {round(s['usage'] * 100)}%")
        for it in s["items"]:
            ox, oy = x + EDGE + it["x"], y0 + EDGE + it["y"]
            if it.get("shape") in ("ellipse", "round"):
                rect(L, ox, oy, ox + it["pl"], oy + it["pw"], "HIDDEN")
                ellipse(L, ox + it["pl"] / 2, oy + it["pw"] / 2, it["pl"] / 2, it["pw"] / 2)
            else:
                rect(L, ox, oy, ox + it["pl"], oy + it["pw"])
            lab = th * 0.8 if min(it["pl"], it["pw"]) > th * 3 else max(8.0, min(it["pl"], it["pw"]) / 3)
            size = f"{round(it['pl'])}x{round(it['pw'])}"
            room = max(4, int((it["pl"] - lab) / (lab * 0.95)))   # jumlah huruf yang muat di papan
            label = f"{it['name']} {size}"
            if len(label) > room:  # nama disingkat, ukuran tetap tampil
                label = (it["name"][: room - len(size) - 1] + " " + size).strip() if room > len(size) + 2 else size[:room]
            text(L, ox + lab * 0.6, oy + it["pw"] / 2 - lab / 2, lab, label)
        summary.setdefault(s["material"], {"sheets": 0, "usage": []})
        summary[s["material"]]["sheets"] += 1
        summary[s["material"]]["usage"].append(s["usage"])
    fy = -((len(sheets) - 1) // cols) * rh - th * 2
    text(L, 0, fy, th * 0.85, f"Lembar {' / '.join(sorted({f'{round(x[0])}x{round(x[1])}' for x in (t['size'] for t in sheets)}))} mm. Angka = urutan lembar dan persen terpakai.")
    text(L, 0, fy - th * 1.4, th * 0.85, f"Mata gergaji {fmt(KERF)} mm, sisa tepi {fmt(EDGE)} mm, papan boleh diputar 90 derajat: cek arah serat kayu sebelum potong.")
    run_cad(L, os.path.join(JOB, "panels"), ("pdf", "svg"))
    global nesting
    nesting = [{"material": k, "sheets": v["sheets"], "usage_pct": round(sum(v["usage"]) / len(v["usage"]) * 100)} for k, v in summary.items()]


nesting = []


def build_3d():
    """solid STEP/GLB (build123d). Lambat untuk bentuk spiral: dijalankan terpisah di belakang."""
    global files
    # ---------------------------------------------------------------- 3) SOLID 3D (build123d)
    t3 = time.time()
    try:
        from build123d import (Box, Cylinder, Compound, Ellipse, Circle, Helix, Location, Plane, Pos, Rot, Color,
                               extrude, sweep, export_step, export_gltf, Axis)

        def color(hexs, alpha=1.0):
            h = hexs.lstrip("#")
            return Color(int(h[0:2], 16) / 255, int(h[2:4], 16) / 255, int(h[4:6], 16) / 255, alpha)

        solids, cache = [], {}
        for p, i in inst:
            s, c = i["size"], i["pos"]
            shape, kind, axis = p.get("shape"), p["kind"], p.get("axis") or "y"
            if kind == "panel" and shape in ("ellipse", "round"):
                thin = min(s, key=lambda k: s[k])
                if thin == "y":
                    solid = extrude(Plane.XZ.offset(0) * Ellipse(s["x"] / 2, s["z"] / 2), amount=s["y"] / 2, both=True)
                elif thin == "x":
                    solid = extrude(Plane.YZ * Ellipse(s["y"] / 2, s["z"] / 2), amount=s["x"] / 2, both=True)
                else:
                    solid = extrude(Plane.XY * Ellipse(s["x"] / 2, s["y"] / 2), amount=s["z"] / 2, both=True)
            elif kind == "bar" and shape == "round":
                d = min(s[k] for k in "xyz" if k != axis)
                solid = Cylinder(d / 2, s[axis])
                solid = {"x": Rot(0, 90, 0), "y": Rot(90, 0, 0), "z": Rot(0, 0, 0)}[axis] * solid
            elif kind == "bar" and shape == "spiral" and p["id"] in cache:
                solid = cache[p["id"]].moved(Location((0, 0, 0)))
            elif kind == "bar" and shape == "spiral":
                tube = float(p["material"].get("p", 16))
                Ln = s[axis]
                R = s["x" if axis != "x" else "y"] / 2 - tube / 2
                turns = float(p.get("turns") or 4)
                hx = Helix(pitch=(Ln - tube) / turns, height=Ln - tube, radius=R, center=(0, 0, -(Ln - tube) / 2))
                prof = Plane(origin=hx @ 0, z_dir=hx % 0) * Circle(tube / 2)
                solid = sweep(prof, path=hx)
                # pelat ujung: digabung sebagai satu rakitan (fuse boolean lambat ±2 dtk per kaki)
                solid = Compound(children=[solid] + [Pos(0, 0, e * (Ln / 2 - 3)) * Cylinder(R + tube / 2, 6) for e in (-1, 1)])
                solid = {"x": Rot(0, 90, 0), "y": Rot(-90, 0, 0), "z": Rot(0, 0, 0)}[axis] * solid
                cache[p["id"]] = solid
            else:
                solid = Box(s["x"], s["y"], s["z"])
            # build123d: Z ke atas. Petakan InCAD (x, y=tinggi, z=depan) -> (x, -z, y)
            solid = Pos(c["x"], -c["z"], c["y"]) * (Rot(90, 0, 0) * solid)
            f = p["finish"]
            solid.color = color(f.get("color", "#cccccc"), 0.45 if f.get("opacity") is not None else 1.0)
            solid.label = f"{p['name']}{'' if len(p['instances']) == 1 else ' #' + str(i['idx'] + 1)}"
            solids.append(solid)
        asm = Compound(label=M.get("name") or "InCAD", children=solids)
        export_step(asm, os.path.join(JOB, "model.step"))
        files.append("model.step")
        try:
            export_gltf(asm, os.path.join(JOB, "model.glb"), binary=True, linear_deflection=0.5, angular_deflection=0.3)  # bawaan terlalu halus: spiral >2 menit, 4 MB
            files.append("model.glb")
        except Exception as e:  # noqa
            warnings.append(f"GLB gagal: {str(e)[:160]}")
    except Exception as e:  # noqa
        warnings.append(f"Solid 3D (STEP) gagal: {str(e)[:200]}")
        traceback.print_exc()


def summary(stage, extra=None):
    d = {"ok": True, "stage": stage, "files": [f for f in files if os.path.exists(os.path.join(JOB, f))], "warnings": warnings,
         "overall": {"W": round(W), "D": round(D), "H": round(H)}, "parts": len(inst), "cutlist": rows, "nesting": nesting}
    d.update(extra or {})
    return d


# MODE: "2d" (gambar saja), "3d" (STEP/GLB, menambah hasil 2D yang sudah ada), atau "all"
MODE = sys.argv[2] if len(sys.argv) > 2 else "all"
part_json = os.path.join(JOB, "result.partial.json")
if MODE in ("2d", "all"):
    build_2d()
    t_cad = time.time() - T0
    json.dump(summary("2d", {"timing": {"cadcraft_s": round(t_cad, 2)}}), open(part_json, "w"), indent=1)
if MODE in ("3d", "all"):
    if MODE == "3d" and os.path.exists(part_json):
        prev = json.load(open(part_json))
        files = prev["files"] + [f for f in files if f not in prev["files"]]
        warnings = prev["warnings"] + warnings
        nesting = prev.get("nesting", [])
        t_cad = prev.get("timing", {}).get("cadcraft_s", 0)
    t3 = time.time()
    build_3d()
    json.dump(summary("done", {"timing": {"cadcraft_s": round(t_cad, 2), "solid3d_s": round(time.time() - t3, 2)}}),
              open(os.path.join(JOB, "result.json"), "w"), indent=1)
print(json.dumps({"ok": True, "mode": MODE, "files": len(files), "warnings": warnings, "s": round(time.time() - T0, 2)}))
