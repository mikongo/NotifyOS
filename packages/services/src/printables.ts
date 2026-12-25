// Turns records into documents. Amounts stay Decimal or string all the way to formatMoney; report figures come from reports.ts.
import { Prisma, type PrismaClient } from "@prisma/client";
import { invoiceTotals } from "./accounting";
import { conflict, notFound } from "./errors";
import type { Block, DocumentSpec } from "./letterhead";
import { formatMoney } from "./money";
import { balanceSheet, cashFlow, profitAndLoss, trialBalanceReport } from "./reports";
import { getCompanyDetails } from "./settings";

export type Printable = { filename: string; spec: DocumentSpec };

const date = (value: Date | null | undefined) => (value ? value.toISOString().slice(0, 10) : "");
const money = (amount: Prisma.Decimal | string, currency: string) => formatMoney(typeof amount === "string" ? amount : amount.toFixed(2), currency);
const fileSafe = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "document";
const percent = (rate: Prisma.Decimal) => `${rate.mul(100).toString()}%`;

type Line = { description: string; quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; discount: Prisma.Decimal; taxRate: Prisma.Decimal };

function lineTable(items: Line[], currency: string): Block {
  return {
    type: "table",
    columns: [
      { label: "Description", width: 34 }, { label: "Qty", width: 9, align: "right" }, { label: "Unit price", width: 18, align: "right" },
      { label: "Discount", width: 13, align: "right" }, { label: "Tax", width: 8, align: "right" }, { label: `Amount (${currency})`, width: 18, align: "right" },
    ],
    rows: items.map((item) => [
      item.description, item.quantity.toString(), money(item.unitPrice, currency).replace(`${currency} `, ""),
      money(item.discount, currency).replace(`${currency} `, ""), percent(item.taxRate),
      // The same rounding that produced the stored totals.
      money(invoiceTotals([{ quantity: item.quantity.toString(), unitPrice: item.unitPrice.toString(), discount: item.discount.toString(), taxRate: item.taxRate.toString() }]).subtotal.toFixed(2), currency).replace(`${currency} `, ""),
    ]),
  };
}

const recipient = (heading: string, organisation: { name: string; address: string | null }) => ({ heading, lines: [organisation.name, organisation.address ?? ""] });

export async function invoiceDocument(db: PrismaClient, id: string): Promise<Printable> {
  const invoice = await db.invoice.findUnique({ where: { id }, include: { organisation: true, items: { orderBy: { position: "asc" } }, payments: true } });
  if (!invoice) throw notFound("Invoice not found");
  const company = await getCompanyDetails(db);
  // Until it is approved and posted it asks for nothing, so it is only a proforma.
  const title = invoice.status === "VOID" ? "Void invoice" : invoice.status === "DRAFT" || invoice.status === "PENDING_APPROVAL" ? "Proforma invoice" : "Invoice";
  const paid = invoice.payments.filter((payment) => !payment.reversedAt).reduce((sum, payment) => sum.plus(payment.amount), new Prisma.Decimal(0));
  const c = invoice.currency;
  const blocks: Block[] = [
    lineTable(invoice.items, c),
    { type: "totals", rows: [["Subtotal", money(invoice.subtotal, c)], ["Tax", money(invoice.tax, c)], ["Total", money(invoice.total, c)],
      ...(invoice.status === "VOID" ? [] : [["Paid", money(paid, c)], ["Balance due", money(invoice.total.minus(paid), c)]] as [string, string][])] },
  ];
  if (invoice.status === "VOID") blocks.push({ type: "text", text: `This invoice was voided${invoice.voidReason ? `: ${invoice.voidReason}` : "."}` });
  else if (company.paymentDetails) blocks.push({ type: "heading", text: "How to pay" }, { type: "text", text: `${company.paymentDetails}\nReference: ${invoice.number}` });
  return {
    filename: fileSafe(invoice.number),
    spec: {
      title, reference: `${title} ${invoice.number}`, to: recipient("Bill to", invoice.organisation),
      details: [["Invoice no.", invoice.number], ["Date", date(invoice.issuedAt ?? invoice.createdAt)], ...(invoice.dueAt ? [["Due", date(invoice.dueAt)] as [string, string]] : []),
        ...(company.kraPin ? [["KRA PIN", company.kraPin] as [string, string]] : [])],
      blocks,
    },
  };
}

export async function receiptDocument(db: PrismaClient, paymentId: string): Promise<Printable> {
  const payment = await db.payment.findUnique({ where: { id: paymentId }, include: { invoice: { include: { organisation: true, payments: true } } } });
  if (!payment) throw notFound("Payment not found");
  if (payment.reversedAt) throw conflict("This payment was reversed, so it has no receipt");
  const { invoice } = payment;
  const company = await getCompanyDetails(db);
  const c = invoice.currency;
  const paid = invoice.payments.filter((row) => !row.reversedAt).reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
  const number = `RCT-${payment.id.slice(0, 8).toUpperCase()}`;
  const method = payment.provider === "MPESA" ? "M-Pesa" : payment.provider === "PAYSTACK" ? "Paystack" : "Bank or cash";
  return {
    filename: number,
    spec: {
      title: "Receipt", reference: `Receipt ${number}`, to: recipient("Received from", invoice.organisation),
      details: [["Receipt no.", number], ["Date", date(payment.date)], ["Paid by", method], ["Payment reference", payment.providerRef],
        ...(company.kraPin ? [["KRA PIN", company.kraPin] as [string, string]] : [])],
      blocks: [
        { type: "table", columns: [{ label: "Description", width: 70 }, { label: `Amount (${c})`, width: 30, align: "right" }],
          rows: [[`Payment towards invoice ${invoice.number}`, money(payment.amount, c).replace(`${c} `, "")]] },
        { type: "totals", rows: [["Invoice total", money(invoice.total, c)], ["Paid to date", money(paid, c)], ["Balance", money(invoice.total.minus(paid), c)], ["Received", money(payment.amount, c)]] },
        { type: "text", text: "Thank you." },
      ],
    },
  };
}

export async function quotationDocument(db: PrismaClient, id: string): Promise<Printable> {
  const quotation = await db.quotation.findUnique({ where: { id }, include: { items: { orderBy: { position: "asc" } }, opportunity: { include: { organisation: true } } } });
  if (!quotation) throw notFound("Quotation not found");
  const c = quotation.currency;
  return {
    filename: fileSafe(quotation.number),
    spec: {
      title: "Quotation", reference: `Quotation ${quotation.number}`, to: recipient("Prepared for", quotation.opportunity.organisation),
      details: [["Quotation no.", quotation.number], ["Date", date(quotation.createdAt)], ...(quotation.validUntil ? [["Valid until", date(quotation.validUntil)] as [string, string]] : [])],
      blocks: [
        { type: "heading", text: quotation.opportunity.title },
        lineTable(quotation.items, c),
        { type: "totals", rows: [["Subtotal", money(quotation.subtotal, c)], ["Tax", money(quotation.tax, c)], ["Total", money(quotation.total, c)]] },
      ],
    },
  };
}

/** Plain text with "#" headings and "-" bullets. */
export function textBlocks(content: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [], bullets: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "text", text: paragraph.join("\n") });
    if (bullets.length) blocks.push({ type: "bullets", items: bullets });
    paragraph = [];
    bullets = [];
  };
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (heading) { flush(); blocks.push({ type: "heading", text: heading[1]! }); }
    else if (bullet) { if (paragraph.length) flush(); bullets.push(bullet[1]!); }
    else { if (bullets.length) flush(); paragraph.push(line); }
  }
  flush();
  return blocks;
}

export async function proposalDocument(db: PrismaClient, id: string): Promise<Printable> {
  const proposal = await db.proposal.findUnique({ where: { id }, include: { opportunity: { include: { organisation: true } } } });
  if (!proposal) throw notFound("Proposal not found");
  return {
    filename: fileSafe(proposal.title),
    spec: {
      title: "Proposal", reference: proposal.title, to: recipient("Prepared for", proposal.opportunity.organisation),
      details: [["Date", date(proposal.sentAt ?? proposal.updatedAt)]],
      blocks: [{ type: "heading", text: proposal.title }, ...textBlocks(proposal.content)],
    },
  };
}

export const REPORT_KINDS = ["pnl", "bs", "cf", "tb"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export async function reportDocument(db: PrismaClient, kind: ReportKind, range: { from: Date; to: Date }): Promise<Printable> {
  const kes = (amount: string) => money(amount, "KES").replace("KES ", "");
  const columns = [{ label: "Account", width: 70 }, { label: "KES", width: 30, align: "right" as const }];
  const rows: string[][] = [];
  const bold: number[] = [];
  const strong = (label: string, amount: string) => { bold.push(rows.length); rows.push([label, amount]); };
  const section = (title: string, items: { code: string; name: string; amount: string }[], label: string, total: string) => {
    strong(title, "");
    for (const item of items) rows.push([`${item.code} ${item.name}`, kes(item.amount)]);
    strong(label, kes(total));
  };
  let title: string;
  let table: Block = { type: "table", columns, rows, bold };

  if (kind === "pnl") {
    title = "Profit and loss";
    const data = await profitAndLoss(db, range);
    section("Revenue", data.revenue.rows, "Total revenue", data.revenue.total);
    section("Expenses", data.expenses.rows, "Total expenses", data.expenses.total);
    strong("Net profit", kes(data.netProfit));
  } else if (kind === "bs") {
    title = "Balance sheet";
    const data = await balanceSheet(db, { to: range.to });
    section("Assets", data.assets.rows, "Total assets", data.assets.total);
    section("Liabilities", data.liabilities.rows, "Total liabilities", data.liabilities.total);
    section("Equity", [...data.equity.rows, { code: "", name: "Earnings to date", amount: data.equity.currentEarnings }], "Total equity", data.equity.total);
    strong("Total liabilities and equity", kes(data.totalLiabilitiesAndEquity));
  } else if (kind === "cf") {
    title = "Cash flow";
    const data = await cashFlow(db, range);
    strong("Opening cash", kes(data.opening));
    for (const part of data.sections) {
      const name = `${part.category.charAt(0)}${part.category.slice(1).toLowerCase()} activities`;
      section(name, part.rows, `Net from ${name.toLowerCase()}`, part.total);
    }
    strong("Net change in cash", kes(data.netChange));
    strong("Closing cash", kes(data.closing));
  } else {
    title = "Trial balance";
    const data = await trialBalanceReport(db, { to: range.to });
    for (const row of data.rows) rows.push([`${row.code} ${row.name}`, row.debit === "0.00" ? "" : kes(row.debit), row.credit === "0.00" ? "" : kes(row.credit)]);
    bold.push(rows.length);
    rows.push(["Total", kes(data.totalDebit), kes(data.totalCredit)]);
    table = { type: "table", columns: [{ label: "Account", width: 50 }, { label: "Debit (KES)", width: 25, align: "right" }, { label: "Credit (KES)", width: 25, align: "right" }], rows, bold };
  }

  const ranged = kind === "pnl" || kind === "cf";
  return {
    filename: `${fileSafe(title)}-${date(range.to)}`,
    spec: {
      title, reference: `${title} ${date(range.to)}`,
      details: ranged ? [["From", date(range.from)], ["To", date(range.to)]] : [["As at", date(range.to)]],
      blocks: [table, { type: "text", text: "Calculated from posted journals only, in KES." }],
    },
  };
}
