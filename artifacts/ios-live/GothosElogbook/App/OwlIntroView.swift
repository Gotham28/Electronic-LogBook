import SwiftUI

struct OwlIntroView: View {
    let onFinished: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var startedAt = Date()

    private let introDuration = 1_350.0
    private let introHold = 2_100.0

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60.0, paused: reduceMotion)) { timeline in
            let elapsed = reduceMotion
                ? introDuration
                : max(0, timeline.date.timeIntervalSince(startedAt) * 1_000)
            let progress = CGFloat(min(1, elapsed / 1_100))
            let easedProgress = CGFloat(1 - pow(1 - Double(progress), 3))

            GeometryReader { geometry in
                let owlSize = min(192, geometry.size.width * 0.55)
                let owlTop = geometry.size.height / 2 - owlSize * 0.7
                let verticalShift = (geometry.size.height - owlTop + owlSize) * (1 - easedProgress)
                let horizontalShift = -36 * (1 - easedProgress)
                let titleOpacity = min(1, max(0, (elapsed - 1_100) / 250))

                ZStack(alignment: .topLeading) {
                    Color(red: 0.969, green: 0.965, blue: 0.945)

                    owl(frame: owlFrame(at: elapsed), size: owlSize)
                        .frame(width: owlSize, height: owlSize)
                        .position(
                            x: geometry.size.width / 2 + horizontalShift,
                            y: owlTop + verticalShift + owlSize / 2
                        )

                    VStack(spacing: 2) {
                        Text("GOTHOS Elogbook")
                            .font(.system(size: 24, weight: .bold, design: .default))
                            .foregroundStyle(Color(red: 0.086, green: 0.298, blue: 0.224))

                        Text("BY GOTHOS LABS")
                            .font(.system(size: 10, weight: .medium))
                            .tracking(1.2)
                            .foregroundStyle(Color(red: 0.392, green: 0.467, blue: 0.424))
                    }
                    .opacity(titleOpacity)
                    .position(x: geometry.size.width / 2, y: owlTop + owlSize + 28)
                }
                .ignoresSafeArea()
            }
        }
        .task {
            startedAt = Date()
            let displayDuration = reduceMotion ? introHold : introDuration + introHold
            try? await Task.sleep(nanoseconds: UInt64(displayDuration * 1_000_000))
            onFinished()
        }
        .accessibilityLabel("Opening GOTHOS Elogbook")
    }

    private func owl(frame: Int, size: CGFloat) -> some View {
        Image("OwlIntroAtlas")
            .resizable()
            .frame(width: size * 5, height: size)
            .offset(x: -CGFloat(frame) * size)
            .frame(width: size, height: size, alignment: .leading)
            .clipped()
            .accessibilityHidden(true)
    }

    private func owlFrame(at elapsed: Double) -> Int {
        if elapsed >= 1_050 {
            return 3
        }

        switch Int(elapsed / 84) % 4 {
        case 0: return 0
        case 2: return 2
        default: return 1
        }
    }
}
