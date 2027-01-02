import { randomUUID } from "node:crypto";
import { describe,expect,it,vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import type { AccessScope } from "@/features/identity/domain/access";
import { UOMS,uomLabel,canEditIndent } from "../domain/indent";
import { createIndents,editIndent,getEditableIndent,confirmIndent,listIndents,deleteIndent } from "./records";

const requester:AccessScope={userId:"creator",userName:"Creator",sites:[1,2],permissions:new Set(["indent.view","indent.create"])};
const reviewer:AccessScope={userId:"reviewer",userName:"Reviewer",sites:[1,2],permissions:new Set(["indent.view","indent.confirm"])};
const viewer:AccessScope={...requester,permissions:new Set(["indent.view"])};
const id=randomUUID(), date="2026-12-30";
const row={id,siteId:1,date,subcontract:"SMR",description:"Hydraulic Oil",uom:"L",quantity:"2",supplier:"Supplier"};
const stored={...row,quantity:{toFixed:()=> "2.000",toString:()=> "2"},requestDate:new Date(date+"T00:00:00Z"),purchaseDate:null,purchaseSupplier:null,createdBy:requester.userId,revision:0,site:{name:"Araku"},createdByName:"Creator",confirmedByName:null};
const edit={...row,revision:0,purchaseDate:null,purchaseSupplier:null,quantity:"3",reason:"Correct quantity"};

function fixture(item:object=stored){
  const findFirst=vi.fn().mockResolvedValue(item);
  const findUnique=vi.fn().mockResolvedValue(null);
  const create=vi.fn().mockResolvedValue({});
  const updateMany=vi.fn().mockResolvedValue({count:1});
  const audit=vi.fn().mockResolvedValue({});
  const findMany=vi.fn().mockResolvedValue([item]);
  const site=vi.fn().mockResolvedValue({active:true});
  const tx={indentItem:{findFirst,findUnique,create,updateMany,findMany,count:vi.fn().mockResolvedValue(1)},site:{findUnique:site},auditLog:{create:audit}};
  const transaction=vi.fn(async(fn:(value:typeof tx)=>Promise<unknown>)=>fn(tx));
  return {db:{...tx,$transaction:transaction} as unknown as PrismaClient,findFirst,findUnique,findMany,create,updateMany,audit,site,transaction};
}

describe("Indent correction rules",()=>{
  it("accepts all six choices and labels metres consistently",async()=>{
    const {db,create}=fixture();
    for(const uom of UOMS)await createIndents(db,requester,[{...row,id:randomUUID(),uom}]);
    expect(create.mock.calls.map(call=>call[0].data.uom)).toEqual(["No","L","Set","Barrel","Mtr","Bundle"]);
    expect(UOMS.map(uomLabel)).toEqual(["No.","L","Set","Barrel","Mtr.","Bundle"]);
    await expect(createIndents(db,requester,[{...row,uom:"Other"}])).rejects.toThrow();
  });
  it("permits only owners of unconfirmed requests or scoped purchase reviewers, in lists and edit loading",async()=>{
    const {db}=fixture();
    expect(canEditIndent(requester,stored)).toBe(true);
    expect(canEditIndent(viewer,stored)).toBe(false);
    expect(canEditIndent({...requester,userId:"other"},stored)).toBe(false);
    expect(canEditIndent({...reviewer,sites:[2]},stored)).toBe(false);
    expect(canEditIndent(reviewer,stored)).toBe(true);
    expect((await listIndents(db,viewer,{})).rows[0].canEdit).toBe(false);
    expect((await listIndents(db,reviewer,{})).rows[0].canEdit).toBe(true);
    expect(await getEditableIndent(db,requester,id)).toMatchObject({id,revision:0,quantity:"2.000",purchaseDate:null});
    await expect(getEditableIndent(db,viewer,id)).rejects.toThrow();
  });
  it("updates the same row with a new duplicate key and an audit snapshot without rewriting attribution",async()=>{
    const {db,updateMany,audit}=fixture();
    await editIndent(db,requester,{...edit,uom:"Mtr"});
    expect(updateMany).toHaveBeenCalledWith({where:{id,revision:0,siteId:1,purchaseDate:null,deletedAt:null},data:expect.objectContaining({uom:"Mtr",quantity:"3.000",descriptionKey:"hydraulic oil",requestKey:expect.stringMatching(/^[a-f0-9]{64}$/),revision:{increment:1}})});
    const data=updateMany.mock.calls[0][0].data;
    for(const attr of ["id","createdBy","createdAt","confirmedBy","confirmedAt"])expect(data).not.toHaveProperty(attr);
    expect(audit.mock.calls[0][0].data).toMatchObject({action:"indent.corrected",actorName:"Creator",subjectId:id,before:{uom:"L",quantity:"2.000"},after:{uom:"Mtr",quantity:"3.000",reason:"Correct quantity"}});
  });
  it("accepts Bundle in a correction and records it in the audit trail",async()=>{
    const {db,updateMany,audit}=fixture();
    await editIndent(db,requester,{...edit,uom:"Bundle"});
    expect(updateMany.mock.calls[0][0].data.uom).toBe("Bundle");
    expect(audit.mock.calls[0][0].data.after.uom).toBe("Bundle");
  });
  it("blocks viewers, other creators, and both unauthorized sites before changing records",async()=>{
    const {db,updateMany,audit}=fixture();
    for(const actor of [viewer,{...requester,userId:"other"},{...reviewer,sites:[2]}])await expect(editIndent(db,actor,edit)).rejects.toThrow();
    await expect(editIndent(db,requester,{...edit,siteId:3})).rejects.toThrow("Site outside");
    expect(updateMany).not.toHaveBeenCalled();expect(audit).not.toHaveBeenCalled();
  });
  it("allows authorized site corrections only to active sites, keeping cross-site snapshots global",async()=>{
    const {db,site,updateMany,audit}=fixture();
    site.mockResolvedValueOnce({active:false});
    await expect(editIndent(db,requester,{...edit,siteId:2})).rejects.toThrow("active site");
    await editIndent(db,requester,{...edit,siteId:2});
    expect(updateMany.mock.calls[0][0].data.siteId).toBe(2);
    expect(audit.mock.calls[0][0].data).toMatchObject({siteId:undefined,before:{siteId:1},after:{siteId:2}});
  });
  it("does not enable purchase confirmation in the edit action and preserves legacy unknown subcontractors",async()=>{
    const {db,updateMany}=fixture({...stored,subcontract:null});
    await expect(editIndent(db,requester,{...edit,purchaseDate:date,purchaseSupplier:"Supplier"})).rejects.toThrow("Confirm purchase");
    await editIndent(db,requester,{...edit,subcontract:null});
    expect(updateMany.mock.calls[0][0].data.subcontract).toBeNull();
    const existing=fixture();
    await expect(editIndent(existing.db,requester,{...edit,subcontract:null})).rejects.toThrow("Select a subcontractor");
  });
  it("only reviewers can correct purchases and cannot remove confirmation or choose an earlier date",async()=>{
    const {db,updateMany}=fixture({...stored,purchaseDate:new Date(date+"T00:00:00Z"),purchaseSupplier:"Purchased supplier"});
    const purchased={...edit,purchaseDate:date,purchaseSupplier:"Corrected supplier"};
    await expect(editIndent(db,requester,purchased)).rejects.toThrow();
    await expect(editIndent(db,reviewer,edit)).rejects.toThrow("purchase date and supplier");
    await expect(editIndent(db,reviewer,{...purchased,purchaseDate:"2026-12-29"})).rejects.toThrow("before");
    await editIndent(db,reviewer,purchased);
    expect(updateMany.mock.calls[0][0].data).toMatchObject({purchaseDate:new Date(date+"T00:00:00Z"),purchaseSupplier:"Corrected supplier"});
    expect(updateMany.mock.calls[0][0].data).not.toHaveProperty("confirmedBy");
  });
  it("rejects stale edits, concurrent changes, duplicate keys, and confirmation of a stale revision",async()=>{
    const {db,updateMany,audit}=fixture();
    await expect(editIndent(db,requester,{...edit,revision:1})).rejects.toThrow("changed");
    await expect(confirmIndent(db,reviewer,{id,revision:1,date,supplier:"Supplier"})).rejects.toThrow("changed");
    updateMany.mockResolvedValueOnce({count:0});
    await expect(editIndent(db,requester,edit)).rejects.toThrow("changed");
    updateMany.mockRejectedValueOnce({code:"P2002"});
    await expect(editIndent(db,requester,edit)).rejects.toThrow("identical");
    expect(audit).not.toHaveBeenCalled();
    await confirmIndent(db,reviewer,{id,revision:0,date,supplier:"Supplier"});
    expect(updateMany.mock.calls.at(-1)?.[0]).toMatchObject({where:{revision:0,purchaseDate:null},data:{revision:{increment:1}}});
  });
  it("requires a reason and valid quantity and leaves an unchanged request alone",async()=>{
    const {db,updateMany,audit}=fixture();
    await expect(editIndent(db,requester,{...edit,reason:" "})).rejects.toThrow("reason");
    await expect(editIndent(db,requester,{...edit,quantity:"0"})).rejects.toThrow("greater than zero");
    await editIndent(db,requester,{...edit,quantity:"2"});
    expect(updateMany).not.toHaveBeenCalled();expect(audit).not.toHaveBeenCalled();
  });
});

describe("Indent deletion",()=>{
  it("archives a request and releases its duplicate key in the same transaction as its audit",async()=>{
    const {db,updateMany,audit,findFirst,transaction}=fixture({...stored,requestKey:"key"});
    await deleteIndent(db,requester,{id,revision:0});
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({where:{id,deletedAt:null,siteId:{in:[1,2]}}}));
    expect(updateMany).toHaveBeenCalledWith({where:{id,revision:0,siteId:1,purchaseDate:null,deletedAt:null},data:{deletedAt:expect.any(Date),requestKey:null,revision:{increment:1}}});
    expect(audit.mock.calls[0][0].data).toMatchObject({action:"indent.deleted",actorName:"Creator",subjectId:id,siteId:1,before:{description:"Hydraulic Oil",requestKey:"key"},after:{deletedAt:expect.any(String)}});
  });
  it("blocks viewers, other creators and out-of-scope reviewers, and protects confirmed purchases from requesters",async()=>{
    const {db,updateMany,audit}=fixture();
    for(const actor of [viewer,{...requester,userId:"other"},{...reviewer,sites:[2]}])await expect(deleteIndent(db,actor,{id,revision:0})).rejects.toThrow();
    expect(updateMany).not.toHaveBeenCalled();expect(audit).not.toHaveBeenCalled();
    const purchased=fixture({...stored,purchaseDate:new Date(date+"T00:00:00Z"),purchaseSupplier:"Actual supplier",requestKey:"key"});
    await expect(deleteIndent(purchased.db,requester,{id,revision:0})).rejects.toThrow();
    await deleteIndent(purchased.db,reviewer,{id,revision:0});
    expect(purchased.audit.mock.calls[0][0].data.before).toMatchObject({purchaseDate:date,purchaseSupplier:"Actual supplier"});
    expect(purchased.updateMany.mock.calls[0][0].data).not.toHaveProperty("purchaseDate");
  });
  it("refuses stale or concurrent deletion without writing an audit event",async()=>{
    const {db,updateMany,audit}=fixture();
    await expect(deleteIndent(db,reviewer,{id,revision:1})).rejects.toThrow("changed");
    updateMany.mockResolvedValueOnce({count:0});
    await expect(deleteIndent(db,reviewer,{id,revision:0})).rejects.toThrow("changed");
    expect(audit).not.toHaveBeenCalled();
  });
  it("excludes archived records from lists and exports and rejects attempts to resave an archived row id",async()=>{
    const {db,findUnique,findMany,create}=fixture();
    await listIndents(db,reviewer,{});
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({deletedAt:null})}));
    findUnique.mockResolvedValue({...stored,deletedAt:new Date()});
    await expect(createIndents(db,requester,[row])).rejects.toThrow("was deleted");
    expect(create).not.toHaveBeenCalled();
  });
});
