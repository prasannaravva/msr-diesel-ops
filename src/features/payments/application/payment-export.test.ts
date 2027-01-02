import { describe, expect, it } from "vitest";
import writeExcelFile from "write-excel-file/node";
import readExcelFile from "read-excel-file/node";
import { paymentWorkbook } from "./payment-export";
import type { PaymentView } from "./payments";
import { STATUS_LABEL } from "../domain/payment";

const payment = (date:string,supplier:string):PaymentView => ({
  id:"private-payment-id",version:1,invoice:null,batchId:"batch",date,siteId:1,site:"Araku",subcontract:"MSR",
  supplier,amount:"210200.50",purpose:"Hydraulic oil",reference:"INV-01",status:"approved",
  directorRemarks:"OK",creator:"Accountant",submittedAt:"2026-10-31T10:00:00.000Z",decidedAt:"2026-10-31T11:00:00.000Z",
  decidedBy:"Director",canEdit:false,canDecide:false, canReopen: false,
});

describe("payment proposal Excel export",()=>{
  it("writes actual Excel workbooks with a date heading for each payment day",async()=>{
    const sheets=paymentWorkbook([payment("2026-10-31","Supplier A"),payment("2026-10-30","Supplier B")]);
    const buffer=await writeExcelFile(sheets).toBuffer();
    const parsed=await readExcelFile(Buffer.from(buffer));
    expect(parsed.map(s=>s.sheet)).toEqual(["31-Oct-2026","30-Oct-2026","Grand total"]);
    for(const sheet of parsed.slice(0,2)){
      const rows=sheet.data;
      expect(rows.slice(0,3).map(r=>r[0])).toEqual(["M.S.R. Projects & Minerals (P) Ltd.","HO, Hyderabad","Payment Proposal Sheet "+sheet.sheet]);
      expect(rows[3]).toEqual(["S.No.","Supplier","Amount (₹)","Site","Subcontract","Purpose","Reference","Status"]);
      expect(rows[4].slice(0,3)).toEqual([1,expect.any(String),210200.50]);
      expect(rows[4][4]).toBe("N/A");
      expect(rows[4][7]).toBe("Approved");
      expect(rows[6][0]).toBe("Entered By: Accountant");
      expect(rows[6][4]).toBe("Approved By: Director");
      expect(JSON.stringify(rows)).not.toContain("private-payment-id");
    }
    expect(parsed[0].data[4][1]).toBe("Supplier A");
    expect(parsed[0].data[5].slice(1,3)).toEqual(["TOTAL",210200.50]);
    expect(parsed[2].data.at(-2)?.slice(0,3)).toEqual(["TOTAL",420401,2]);
    expect(parsed[1].data[4][1]).toBe("Supplier B");
    expect(sheets[0]).toMatchObject({stickyRowsCount:4,showGridLines:false,columns:expect.arrayContaining([{width:50}]),data:expect.arrayContaining([expect.arrayContaining([expect.objectContaining({columnSpan:8,backgroundColor:"#C4D7EB",align:"center"})])])});
  });
  it("exports corrected subcontract labels but retains unknown historical entries and exact totals",async()=>{
    const values = ["MSR","SMR","Rockteck","Balaji",null] as const;
    const payments=values.map((subcontract,i)=>({...payment("2026-10-31",`Supplier ${i}`),subcontract,amount:"10.20"}));
    const [sheet]=await readExcelFile(Buffer.from(await writeExcelFile(paymentWorkbook(payments)).toBuffer()));
    expect(sheet.data.slice(4,9).map(row=>row[4])).toEqual(["N/A","SMR","Rocktec","Balaji",null]);
    expect(sheet.data.at(-2)?.slice(1,3)).toEqual(["TOTAL",51]);
    expect(payments.map(p=>p.subcontract)).toEqual(values);
  });
  it("adds a numeric bold black formula total directly beneath Amount",async()=>{
    const sheets=paymentWorkbook(["10000.10","20000.20","15000.30","25000.40"].map((amount,i)=>({...payment("2026-10-31",`Supplier ${i}`),amount})));
    const row=sheets[0].data.at(-2)!;
    expect(row[1]).toMatchObject({value:"TOTAL",fontWeight:"bold",textColor:"#000000"});
    expect(row[2]).toMatchObject({value:70001,type:Number,formula:"SUM(C5:C8)",fontWeight:"bold",textColor:"#000000"});
    const [sheet]=await readExcelFile(Buffer.from(await writeExcelFile(sheets).toBuffer()));
    expect(sheet.data.at(-2)?.slice(1,3)).toEqual(["TOTAL",70001]);
    expect(sheet.data.slice(4,8).map(row=>row[0])).toEqual([1,2,3,4]);
  });
  it("deduplicates entered-by and approved-by names without attributing unapproved payments",async()=>{
    const rows = [
      payment("2026-10-31","First"),
      {...payment("2026-10-31","Second"),creator:"Murali",status:"held" as const,decidedBy:"Holding Director"},
      {...payment("2026-10-31","Third"),creator:"Murali",status:"clarification" as const,decidedBy:"Clarifying Director"},
      {...payment("2026-10-31","Fourth"),creator:"Murali",decidedBy:"Second Director"},
      payment("2026-10-31","Fifth"),
    ];
    const [sheet]=paymentWorkbook(rows);
    const footer=sheet.data.at(-1)!;
    expect(footer[0]).toMatchObject({value:"Entered By: Accountant, Murali",align:"left",fontSize:9,columnSpan:4});
    expect(footer[4]).toMatchObject({value:"Approved By: Director, Second Director (3 of 5 payments)",align:"right",fontSize:9,columnSpan:4});
    const [pending]=paymentWorkbook([{...rows[1],status:"pending"}]);
    expect(pending.data.at(-1)?.[4]).toMatchObject({value:"Approved By: —"});
    expect(JSON.stringify(sheet.data)).not.toContain("Holding Director");
    expect(JSON.stringify(sheet.data)).not.toContain("Clarifying Director");
  });
  it("shows each payment's status and how much of a mixed total is approved, on every sheet",async()=>{
    const held={...payment("2026-10-30","Held supplier"),status:"held" as const,decidedBy:"Holding Director"};
    const sheets=paymentWorkbook([payment("2026-10-31","Approved supplier"),payment("2026-10-30","Other supplier"),held]);
    const [approvedDay,mixedDay,total]=await readExcelFile(Buffer.from(await writeExcelFile(sheets).toBuffer()));
    expect(approvedDay.data.at(-1)?.[4]).toBe("Approved By: Director");
    expect(mixedDay.data.slice(4,6).map(row=>row[7])).toEqual(["Approved",STATUS_LABEL.held]);
    expect(mixedDay.data.at(-1)?.[4]).toBe("Approved By: Director (1 of 2 payments)");
    expect(total.data.at(-1)?.[2]).toBe("Approved By: Director (2 of 3 payments)");
  });
  it("uses the requested date even when there are no payments",async()=>{
    const [sheet]=await readExcelFile(Buffer.from(await writeExcelFile(paymentWorkbook([],"2026-10-31","2026-10-31")).toBuffer()));
    expect(sheet.data[2][0]).toBe("Payment Proposal Sheet 31-Oct-2026");
  });
});
