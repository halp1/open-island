import SwiftUI

/// Fixed pixel illustrations. The gripping hand straddles the panel edge.
struct IslandCompanion: View {
    let gripping: Bool

    var body: some View {
        Canvas { context, size in
            let pixel: CGFloat = gripping ? 2.5 : 1.25
            let coral = Color(red: 0.91, green: 0.52, blue: 0.37)
            func block(_ x: Int, _ y: Int, _ width: Int, _ height: Int, color: Color = coral) {
                let rect = CGRect(x: x, y: y, width: width, height: height)
                context.fill(Path(rect), with: .color(color))
            }

            context.scaleBy(x: pixel, y: pixel)
            if gripping {
                block(14, 1, 3, 2)
                block(15, 0, 3, 2)
                context.translateBy(x: 16, y: 2)
                context.rotate(by: .degrees(-14))
                context.translateBy(x: -16, y: 0)
            } else {
                block(16, 4, 2, 2)
            }
            block(2, 0, 14, 8)
            block(0, 4, 2, 2)
            for x in [3, 5, 12, 14] { block(x, 8, 1, 3) }
            for x in [5, 12] { block(x, 2, 1, 2, color: .black) }
        }
        .frame(width: gripping ? 48 : 22.5, height: gripping ? 42 : 14)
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
            IslandCompanion(gripping: true)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
