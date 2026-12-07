import XCTest
import SwiftUI
@testable import OpenIslandApp

final class LaTeXMarkdownPreprocessorTests: XCTestCase {
    func testInlineMathTransformation() {
        let input = "The formula $E = mc^2$ is famous."
        let output = LaTeXMarkdownPreprocessor.preprocess(input)
        XCTAssertTrue(output.contains("![E = mc^2](latex://inline/"))
    }

    func testInlineParenMathTransformation() {
        let input = "The formula \\(x + y = z\\) is simple."
        let output = LaTeXMarkdownPreprocessor.preprocess(input)
        XCTAssertTrue(output.contains("![x + y = z](latex://inline/"))
    }

    func testInlineMathWithUnbalancedBracketsSurvivesMarkdownParsing() throws {
        for formula in [#"\left. x \right]"#, #"\left[ x \right."#] {
            let output = LaTeXMarkdownPreprocessor.preprocess("$\(formula)$")
            let parsed = try AttributedString(markdown: output)
            let url = try XCTUnwrap(parsed.runs.compactMap { $0.imageURL }.first)
            let payload = String(url.path.dropFirst())
            XCTAssertEqual(url.scheme, "latex")
            XCTAssertEqual(Data(base64Encoded: payload), Data(formula.utf8))
            XCTAssertEqual(String(parsed.characters), formula)
        }
    }

    func testDisplayMathTransformation() {
        let input = "Display:\n$$\n\\sum x\n$$\nDone."
        let output = LaTeXMarkdownPreprocessor.preprocess(input)
        XCTAssertTrue(output.contains("```math\n\\sum x\n```"))
    }

    func testDisplayBracketMathTransformation() {
        let input = "Display:\n\\[\n\\int_0^1 f(x) dx\n\\]\nDone."
        let output = LaTeXMarkdownPreprocessor.preprocess(input)
        XCTAssertTrue(output.contains("```math\n\\int_0^1 f(x) dx\n```"))
    }

    func testCodeBlockProtection() {
        let input = "Code block:\n```\n$x = 1\n```\nAnd formula $y = 2$."
        let output = LaTeXMarkdownPreprocessor.preprocess(input)
        XCTAssertTrue(output.contains("```\n$x = 1\n```"))
        XCTAssertTrue(output.contains("![y = 2](latex://inline/"))
    }

    func testUnclosedStreamingFenceProtectsCodeThroughEndOfInput() {
        for fence in ["```sh", "~~~sh", "  ````sh"] {
            let input = "Equation $x + 1$\n\n\(fence)\necho '$a + b$'\n"
            let output = LaTeXMarkdownPreprocessor.preprocess(input)
            XCTAssertTrue(output.contains("![x + 1](latex://inline/"))
            XCTAssertTrue(output.hasSuffix("\(fence)\necho '$a + b$'\n"))
        }
    }

    func testFenceOnlyClosesOnMatchingLineWithEnoughMarkers() {
        let code = "````sh\necho '```` $a + b$'\n```\n~~~~\necho '$c + d$'\n`````\n"
        let output = LaTeXMarkdownPreprocessor.preprocess(code + "Equation $x + 1$")
        XCTAssertTrue(output.hasPrefix(code))
        XCTAssertTrue(output.contains("![x + 1](latex://inline/"))
    }

    func testInlineCodeProtection() {
        let input = "Inline code `$x` should stay code, but $y = 1$ is math."
        let output = LaTeXMarkdownPreprocessor.preprocess(input)
        XCTAssertTrue(output.contains("`$x`"))
        XCTAssertTrue(output.contains("![y = 1](latex://inline/"))
    }

    func testInlineCodeRequiresMatchingBacktickRunLengths() throws {
        let code = "``echo `$not math$` and $also not math$``"
        let output = LaTeXMarkdownPreprocessor.preprocess(code + " then $x + 1$")
        XCTAssertTrue(output.hasPrefix(code))
        let parsed = try AttributedString(markdown: output)
        XCTAssertEqual(parsed.runs.compactMap { $0.imageURL }.count, 1)

        let unmatched = LaTeXMarkdownPreprocessor.preprocess("A ` marker, $x + 1$, and `` two markers.")
        XCTAssertTrue(unmatched.contains("![x + 1](latex://inline/"))
    }

    func testCurrencyPreserved() {
        let input = "This costs $50 and that costs $10.99 or $5k."
        let output = LaTeXMarkdownPreprocessor.preprocess(input)
        XCTAssertEqual(input, output)
    }

    func testEscapedDollarPreserved() {
        let input = "Price is \\$100 per unit."
        let output = LaTeXMarkdownPreprocessor.preprocess(input)
        XCTAssertEqual(input, output)
    }

    func testEinsteinEquation() {
        let text = "The Einstein field equation is $G_{\\mu\\nu} + \\Lambda g_{\\mu\\nu} = \\frac{8\\pi G}{c^4} T_{\\mu\\nu}$."
        let preprocessed = LaTeXMarkdownPreprocessor.preprocess(text)
        print("Preprocessed Einstein:", preprocessed)
        XCTAssertTrue(preprocessed.contains("latex://inline/"))
    }

    @MainActor
    func testLaTeXRendererValidMath() {
        let image = LaTeXRenderer.render(latex: "\\frac{a}{b}", fontSize: 14, textColor: .white)
        XCTAssertNotNil(image)
    }

    @MainActor
    func testLaTeXRendererInvalidMathFallsBack() {
        let image = LaTeXRenderer.render(latex: "\\frac{incomplete", fontSize: 14, textColor: .white)
        XCTAssertNil(image)
    }
}
