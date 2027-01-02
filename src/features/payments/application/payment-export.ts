import type { Row, CellObject } from "write-excel-file/node";
import { Refused } from "@/features/identity/domain/access";
import type { PaymentView } from "./payments";
import { STATUS_LABEL, subcontractLabel, toPaise } from "../domain/payment";
import { dateHeading, rangeHeading, reportStyle, reportHeading, reportCell, indianCurrencyFormat, type ReportSheet } from "@/features/exports/report-workbook";

const columns = [
  ["S.No.", 8], ["Supplier", 30], ["Amount (₹)", 20], ["Site", 22],
  ["Subcontract", 16], ["Purpose", 50], ["Reference", 30], ["Status", 22],
] as const;
export const paymentDateHeading = dateHeading;
function total(payments:PaymentView[]){
  const paise=payments.reduce((sum,p)=>sum+(toPaise(p.amount)??BigInt(0)),BigInt(0));
  // Excel stores at most 15 significant digits. Refuse an inexact financial export.
  if(paise>BigInt("999999999999999"))throw new Refused("The total is too large for exact Excel currency formatting. Narrow the dates or site.");
  return Number(paise)/100;
}
const totalStyle = {...reportStyle,backgroundColor:"#DCE8F4",fontWeight:"bold",textColor:"#000000",height:26} as const;

function totalRow(amount:number,count:number,formula?:string):Row {
  return [
    {...totalStyle,value:"",type:String},
    {...totalStyle,value:"TOTAL",type:String,align:"right"},
    {...totalStyle,value:amount,type:Number,format:indianCurrencyFormat(amount),align:"right",...(formula?{formula}:{})},
    ...Array.from({length:count-3},():CellObject=>({...totalStyle,value:"",type:String})),
  ];
}
/** Preserve recorded display names, not the exporting user's identity.
 * A report may include multiple enterers and approving Directors, and payments nobody has approved: the foot then
 * says how many the approval covers, so it is never read as approving the whole total.
 */
function signatureRow(payments: PaymentView[], count: number): Row {
  const names = (values: string[]) => [...new Set(values.map(value => value.trim()).filter(Boolean))].join(", ") || "—";
  const entered = `Entered By: ${names(payments.map(p => p.creator))}`;
  const approvals = payments.filter(p => p.status === "approved");
  const covers = approvals.length && approvals.length < payments.length ? ` (${approvals.length} of ${payments.length} payments)` : "";
  const approved = `Approved By: ${names(approvals.map(p => p.decidedBy))}${covers}`;
  const left = Math.ceil(count / 2), right = count - left;
  const height = Math.max(23, 13 * Math.ceil(Math.max(entered.length, approved.length) / (count === 3 ? 34 : 65)) + 8);
  const style = {...reportStyle, fontSize: 9, textColor: "#000000", backgroundColor: "#FFFFFF", height} as const;
  return [
    {...style, value: entered, type: String, align: "left", columnSpan: left},
    ...Array<null>(left - 1).fill(null),
    {...style, value: approved, type: String, align: "right", ...(right > 1 ? {columnSpan: right} : {})},
    ...Array<null>(right - 1).fill(null),
  ];
}
function makeSheet(payments: PaymentView[], heading: string, name: string): ReportSheet {
  const rows:Row[]=[
    ...reportHeading(`Payment Proposal Sheet ${heading}`,columns.length),
    columns.map(([value]) => ({ ...reportStyle, value, type: String, fontWeight: "bold", backgroundColor: "#DCE8F4", align: "center", height: 25 })),
  ];
  for (const [index,p] of payments.entries()) {
    const values = [index + 1, p.supplier, p.amount ? Number(p.amount) : "", p.site, subcontractLabel(p.subcontract, ""), p.purpose, p.reference, STATUS_LABEL[p.status]];
    rows.push(values.map((value,i)=>i === 0 ? {...reportCell(value,columns[i][1],index),align:"center"} : reportCell(value,columns[i][1],index,i===2)));
  }
  rows.push(totalRow(total(payments),columns.length,payments.length?`SUM(C5:C${4+payments.length})`:undefined));
  rows.push(signatureRow(payments,columns.length));
  return {sheet:name,data:rows,columns:columns.map(([,width])=>({width})),headerRows:4,stickyRowsCount:4,showGridLines:false,orientation:"landscape"};
}

/** A separate sheet per business date preserves date attribution without a date column.
 * A range summary is appended when more than one day is present.
 */
export function paymentWorkbook(payments: PaymentView[], from = "", to = ""): ReportSheet[] {
  const grouped = new Map<string, PaymentView[]>();
  for (const payment of payments) {
    const day = grouped.get(payment.date) ?? [];
    day.push(payment);
    grouped.set(payment.date, day);
  }
  if (!grouped.size) return [makeSheet([],rangeHeading(from,to),"Payments")];
  const ordered=[...grouped.entries()].sort(([a],[b])=>b.localeCompare(a));
  const sheets=ordered.map(([date,values])=>makeSheet(values,dateHeading(date),dateHeading(date)));
  if(ordered.length>1){
    const summaryRows:Row[]=[
      ...reportHeading(`Payment Proposal Sheet ${rangeHeading(from,to)} – Grand Total`,3),
      ["Payment day","Amount (₹)","Payments"].map(value=>({...reportStyle,value,type:String,fontWeight:"bold",backgroundColor:"#DCE8F4",align:"center",height:25})),
      ...ordered.map(([date,values],i)=>[reportCell(dateHeading(date),28,i),reportCell(total(values),20,i,true),reportCell(values.length,14,i)]),
      [{...totalStyle,value:"TOTAL",type:String,align:"right"},{...totalStyle,value:total(payments),type:Number,format:indianCurrencyFormat(total(payments)),align:"right",formula:`SUM(B5:B${4+ordered.length})`},{...totalStyle,value:payments.length,type:Number,align:"right",formula:`SUM(C5:C${4+ordered.length})`}],
    ];
    summaryRows.push(signatureRow(payments,3));
    sheets.push({sheet:"Grand total",data:summaryRows,columns:[{width:36},{width:24},{width:36}],headerRows:4,stickyRowsCount:4,showGridLines:false,orientation:"landscape"});
  }
  return sheets;
}
