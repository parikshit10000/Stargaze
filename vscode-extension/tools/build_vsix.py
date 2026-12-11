#!/usr/bin/env python3
"""Build the companion extension into a .vsix (no vsce, no npm).

    python vscode-extension/tools/build_vsix.py
    python vscode-extension/tools/build_vsix.py --src DIR --out FILE.vsix

Writes dist/claude-read-aloud-button.vsix by default. A .vsix is a zip:
extension.vsixmanifest + [Content_Types].xml + the files under extension/.
The layout matches what vsce produced for 0.2.0 (README.md -> readme.md,
LICENSE -> LICENSE.txt), so installing it updates the old one in place.
The repo's NOTICE (the credits) ships as NOTICE.txt. Tests, tools and caches
are left out. Runs on Python 3.9 and later.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
import zipfile
from xml.sax.saxutils import escape

HERE = pathlib.Path(__file__).resolve().parent.parent
REQUIRED_INJECT = ("buttons.js", "sky.js")
CONTENT_TYPES = {
    ".js": "application/javascript",
    ".json": "application/json",
    ".md": "text/markdown",
    ".png": "image/png",
    ".py": "application/octet-stream",
    ".txt": "text/plain",
    ".vsixmanifest": "text/xml",
}


def collect(src: pathlib.Path) -> list[tuple[pathlib.Path, str]]:
    """(file on disk, path inside the vsix) for everything that ships."""
    out = []

    def need(rel: str, arc: str | None = None) -> None:
        f = src / rel
        if not f.is_file():
            sys.exit(f"build_vsix: missing {f}")
        out.append((f, "extension/" + (arc or rel)))

    need("package.json")
    need("extension.js")
    need("live-server.js")
    need("find-plugin.js")
    need("find-claude-code.js")
    # Run by the editor after an uninstall ("vscode:uninstall"): takes the
    # patch back out of Claude Code.
    need("uninstall.js")
    need("patch-composer-button.py")
    for name in REQUIRED_INJECT:
        if not (src / "inject" / name).is_file():
            sys.exit(f"build_vsix: missing inject/{name} - the patch would refuse to "
                     "apply without it. Not building a broken package.")
    for f in sorted((src / "inject").glob("*.js")):
        out.append((f, "extension/inject/" + f.name))
    need("icon.png")
    need("README.md", "readme.md")
    need("LICENSE", "LICENSE.txt")
    # The credits for the recipes and ideas we used live at the repo root.
    notice = next((f for f in (src / "NOTICE", src.parent / "NOTICE") if f.is_file()), None)
    if notice is None:
        sys.exit(f"build_vsix: missing NOTICE (looked in {src} and {src.parent}) - "
                 "the credits must ship. Not building.")
    out.append((notice, "extension/NOTICE.txt"))
    return out


def manifest(pkg: dict) -> str:
    repo = (pkg.get("repository") or {}).get("url", "")
    if repo and not repo.endswith(".git"):
        repo += ".git"
    base = repo[:-4] if repo.endswith(".git") else repo
    links = ""
    if repo:
        links = (
            f'\t\t\t\t<Property Id="Microsoft.VisualStudio.Services.Links.Source" Value="{escape(repo)}" />\n'
            f'\t\t\t\t<Property Id="Microsoft.VisualStudio.Services.Links.Getstarted" Value="{escape(repo)}" />\n'
            f'\t\t\t\t<Property Id="Microsoft.VisualStudio.Services.Links.GitHub" Value="{escape(repo)}" />\n'
            f'\t\t\t\t<Property Id="Microsoft.VisualStudio.Services.Links.Support" Value="{escape(base)}/issues" />\n'
            f'\t\t\t\t<Property Id="Microsoft.VisualStudio.Services.Links.Learn" Value="{escape(base)}#readme" />\n')
    q = lambda s: escape(str(s), {'"': "&quot;"})
    return f"""<?xml version="1.0" encoding="utf-8"?>
\t<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
\t\t<Metadata>
\t\t\t<Identity Language="en-US" Id="{q(pkg['name'])}" Version="{q(pkg['version'])}" Publisher="{q(pkg['publisher'])}" />
\t\t\t<DisplayName>{q(pkg.get('displayName', pkg['name']))}</DisplayName>
\t\t\t<Description xml:space="preserve">{q(pkg.get('description', ''))}</Description>
\t\t\t<Tags>keybindings</Tags>
\t\t\t<Categories>{q(','.join(pkg.get('categories', [])))}</Categories>
\t\t\t<GalleryFlags>Public</GalleryFlags>
\t\t\t<Properties>
\t\t\t\t<Property Id="Microsoft.VisualStudio.Code.Engine" Value="{q(pkg['engines']['vscode'])}" />
\t\t\t\t<Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value="" />
\t\t\t\t<Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value="" />
\t\t\t\t<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace" />
\t\t\t\t<Property Id="Microsoft.VisualStudio.Code.LocalizedLanguages" Value="" />
\t\t\t\t<Property Id="Microsoft.VisualStudio.Code.EnabledApiProposals" Value="" />
\t\t\t\t<Property Id="Microsoft.VisualStudio.Code.ExecutesCode" Value="true" />
{links}\t\t\t\t<Property Id="Microsoft.VisualStudio.Services.GitHubFlavoredMarkdown" Value="true" />
\t\t\t\t<Property Id="Microsoft.VisualStudio.Services.Content.Pricing" Value="Free"/>
\t\t\t</Properties>
\t\t\t<License>extension/LICENSE.txt</License>
\t\t\t<Icon>extension/icon.png</Icon>
\t\t</Metadata>
\t\t<Installation>
\t\t\t<InstallationTarget Id="Microsoft.VisualStudio.Code"/>
\t\t</Installation>
\t\t<Dependencies/>
\t\t<Assets>
\t\t\t<Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
\t\t\t<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/readme.md" Addressable="true" />
\t\t\t<Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true" />
\t\t\t<Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/icon.png" Addressable="true" />
\t\t</Assets>
\t</PackageManifest>
"""


def content_types(arcs: list[str]) -> str:
    exts = sorted({pathlib.PurePosixPath(a).suffix.lower() for a in arcs} | {".vsixmanifest"})
    rows = "".join(
        f'<Default Extension="{e}" ContentType="{CONTENT_TYPES.get(e, "application/octet-stream")}"/>'
        for e in exts if e)
    return ('<?xml version="1.0" encoding="utf-8"?>\n'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            + rows + "</Types>")


def build(src: pathlib.Path, out: pathlib.Path) -> pathlib.Path:
    pkg = json.loads((src / "package.json").read_text(encoding="utf-8"))
    for key in ("name", "publisher", "version", "engines"):
        if key not in pkg:
            sys.exit(f"build_vsix: package.json has no {key}")
    files = collect(src)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(out.suffix + ".tmp")
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("extension.vsixmanifest", manifest(pkg))
        z.writestr("[Content_Types].xml", content_types([a for _, a in files]))
        for f, arc in files:
            z.write(f, arc)
    tmp.replace(out)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--src", default=str(HERE), help="the vscode-extension folder")
    ap.add_argument("--out", default=None, help="where to write the .vsix")
    a = ap.parse_args()
    src = pathlib.Path(a.src).resolve()
    out = pathlib.Path(a.out) if a.out else src / "dist" / "claude-read-aloud-button.vsix"
    path = build(src, out)
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
    print(f"built {path} ({path.stat().st_size // 1024} KB, {len(names)} entries)")
    for n in names:
        print("  " + n)


if __name__ == "__main__":
    main()
