import XCTest
@testable import Ebby

/// The phone's models read the server's own snapshots (server/test/api/snapshots/phone_*.json), so a field renamed or
/// dropped on either side fails here.
final class ContractTests: XCTestCase {
    private func snapshot<T: Decodable>(_ name: String, as: T.Type) throws -> T {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let url = root.appending(path: "server/test/api/snapshots/\(name).json")
        let body = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        return try JSON.decoder.decode(T.self, from: JSONSerialization.data(withJSONObject: body["body"]!))
    }

    func testEveryScreenDecodes() throws {
        let month = try snapshot("phone_month", as: MonthScreen.self)
        XCTAssertEqual(month.left?.amount ?? 0, 245.16, accuracy: 0.001)
        XCTAssertFalse(try snapshot("phone_bills", as: BillsScreen.self).suggested.isEmpty)
        XCTAssertFalse(try snapshot("phone_spending", as: SpendingScreen.self).categories.isEmpty)
        XCTAssertFalse(try snapshot("phone_category_category_delivery", as: CategoryScreen.self).payments.isEmpty)
        XCTAssertFalse(try snapshot("phone_kept", as: KeptScreen.self).months.isEmpty)
        XCTAssertEqual(try snapshot("phone_statement_month_2026_09", as: Statement.self).month, "2026-09")
        XCTAssertTrue(try snapshot("phone_pay_month_2026_09", as: PayScreen.self).items.contains { $0.kind == "income" && $0.counted })
        XCTAssertFalse(try snapshot("phone_questions", as: Questions.self).items.isEmpty)
        XCTAssertFalse(try snapshot("phone_search_q_wolt", as: SearchResults.self).items.isEmpty)
        XCTAssertFalse(try snapshot("phone_categories", as: [Ebby.Category].self).isEmpty)
        _ = try snapshot("payment_id_payment", as: PaymentDetail.self)
    }

    /// Where the euro sign and the thousands mark go is the phone's locale; the sign and the rounding are ours.
    func testMoneyReadsLikeAPerson() {
        let digits = { (s: String) in s.filter(\.isNumber) }
        XCTAssertTrue(Money.signed(-419.4).hasPrefix("−"))
        XCTAssertEqual(digits(Money.signed(-419.4)), "419")
        XCTAssertTrue(Money.signed(2400).hasPrefix("+"))
        XCTAssertEqual(digits(Money.signed(2400)), "2400")
        XCTAssertEqual(digits(Money.signed(0.3)), "0")
        XCTAssertFalse(Money.signed(0.3).contains("+") || Money.signed(0.3).contains("−"))
        XCTAssertTrue(Money.whole(-3.88).hasPrefix("−"))
        XCTAssertEqual(digits(Money.whole(-3.88)), "4")
        XCTAssertEqual(digits(Money.cents(26.26)), "2626")
    }
}
