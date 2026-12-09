#!/usr/bin/env swift
// Generates a 1024x1024 PNG app icon: blue Big Sur-style rounded square with a
// white SF Symbol in the center. Run from the project root:
//   swift Scripts/generate-icon.swift

import AppKit
import Foundation

let size = CGSize(width: 1024, height: 1024)
let image = NSImage(size: size)
image.lockFocus()

// Rounded blue background
let bgRect = NSRect(origin: .zero, size: size)
let bgPath = NSBezierPath(
    roundedRect: bgRect,
    xRadius: size.width * 0.225,
    yRadius: size.height * 0.225
)
NSColor(srgbRed: 0.0, green: 0.48, blue: 1.0, alpha: 1.0).setFill()
bgPath.fill()

// Centered white SF Symbol
let config = NSImage.SymbolConfiguration(pointSize: 600, weight: .bold)
if let symbol = NSImage(systemSymbolName: "sparkles", accessibilityDescription: nil)?
    .withSymbolConfiguration(config) {
    let tintConfig = NSImage.SymbolConfiguration(paletteColors: [.white])
    let tinted = symbol.withSymbolConfiguration(tintConfig) ?? symbol

    let aspect = tinted.size
    let targetHeight = size.height * 0.55
    let scale = targetHeight / aspect.height
    let drawSize = CGSize(width: aspect.width * scale, height: aspect.height * scale)
    let drawOrigin = CGPoint(
        x: (size.width - drawSize.width) / 2,
        y: (size.height - drawSize.height) / 2
    )
    tinted.draw(
        in: NSRect(origin: drawOrigin, size: drawSize),
        from: .zero,
        operation: .sourceOver,
        fraction: 1.0
    )
}

image.unlockFocus()

guard let tiff = image.tiffRepresentation,
      let rep = NSBitmapImageRep(data: tiff),
      let png = rep.representation(using: .png, properties: [:]) else {
    FileHandle.standardError.write(Data("PNG generation failed\n".utf8))
    exit(1)
}

let outDir = "build"
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
let outPath = "\(outDir)/AppIcon.png"
try png.write(to: URL(fileURLWithPath: outPath))
print("Wrote \(outPath)")
