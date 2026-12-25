import SwiftUI

/// Bundled Clawd GIFs. SPM may keep the Clawd subdirectory or flatten it.
@MainActor
private enum CompanionArt {
    static let idle = load("idle")
    static let typing = load("typing")
    static let sleeping = load("sleeping")

    private static func load(_ name: String) -> NSImage? {
        let url = Bundle.appResources.url(
            forResource: name,
            withExtension: "gif",
            subdirectory: "Clawd"
        ) ?? Bundle.appResources.url(forResource: name, withExtension: "gif")
        guard let url else { return nil }
        return NSImage(contentsOf: url)
    }
}

private struct CompanionGIF: NSViewRepresentable {
    let image: NSImage
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeNSView(context: Context) -> NSImageView {
        let view = NSImageView()
        view.imageScaling = .scaleProportionallyUpOrDown
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        return view
    }

    func updateNSView(_ view: NSImageView, context: Context) {
        if view.image !== image { view.image = image }
        view.animates = !reduceMotion
    }
}

struct CompanionStatus: View {
    let mode: UnifiedBars.Mode
    @State private var asleep = false

    var body: some View {
        Group {
            if mode == .idle, let idle = CompanionArt.idle {
                CompanionGIF(image: asleep ? CompanionArt.sleeping ?? idle : idle)
                    .task {
                        asleep = false
                        do {
                            try await Task.sleep(for: .seconds(120))
                            asleep = true
                        } catch { return }
                    }
            } else if mode == .running, let typing = CompanionArt.typing {
                CompanionGIF(image: typing)
            } else {
                UnifiedBars(mode: mode, size: 24)
            }
        }
        .frame(width: 24, height: 24)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The gripping hand straddles the panel edge.
struct IslandCompanion: View {
    let completed: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var swung = false

    var body: some View {
        Canvas { context, _ in
            let pixel: CGFloat = 2.5
            let coral = Color(red: 0.91, green: 0.52, blue: 0.37)
            func block(_ x: Int, _ y: Int, _ width: Int, _ height: Int, color: Color = coral) {
                let rect = CGRect(x: x, y: y, width: width, height: height)
                context.fill(Path(rect), with: .color(color))
            }

            context.scaleBy(x: pixel, y: pixel)
            block(14, 1, 3, 2)
            block(15, 0, 3, 2)
            context.translateBy(x: 16, y: 2)
            context.rotate(by: .degrees(-14))
            context.translateBy(x: -16, y: 0)
            block(2, 0, 14, 8)
            block(0, 4, 2, 2)
            for x in [3, 5, 12, 14] { block(x, 8, 1, 3) }
            for x in [5, 12] {
                if completed {
                    block(x - 1, 3, 3, 1, color: .black)
                    block(x, 2, 1, 1, color: .black)
                } else {
                    block(x, 2, 1, 2, color: .black)
                }
            }
        }
        .frame(width: 48, height: 42)
        .rotationEffect(
            .degrees(reduceMotion || swung ? 0 : 13),
            anchor: UnitPoint(x: 40 / 48, y: 5 / 42)
        )
        .onAppear {
            withAnimation(.spring(response: 0.46, dampingFraction: 0.42)) { swung = true }
        }
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

struct IslandNotificationAccent: View {
    let completed: Bool
    @State private var appeared = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(alignment: .top, spacing: 2) {
            Image(systemName: completed ? "sparkles" : "questionmark")
                .font(.system(size: 15, weight: .bold, design: .rounded))
                .foregroundStyle(Color(red: 1, green: 0.89, blue: 0.63))
                .shadow(color: .black.opacity(0.6), radius: 1, y: 1)
                .symbolEffect(.bounce, options: .nonRepeating, value: appeared)
                .onAppear { appeared = !reduceMotion }
                .padding(.top, 9)
            IslandCompanion(completed: completed)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
