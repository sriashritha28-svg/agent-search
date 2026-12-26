const fs=require("node:fs");
const esc=s=>s.replace(/[()\\]/g,"\\$&");
const text=(x,y,s,size=11)=>`BT /F1 ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`;
const page1=[
 text(48,742,"NORTHSTAR SUPPLY CO.",22),text(48,706,"Illustrative annual report | 2026",16),
 text(48,681,"FICTIONAL SAMPLE - prepared solely to demonstrate Agent Search.",10),
 ...[
 "Business overview","Northstar supplies industrial equipment, field services and logistics support.",
 "Our divisions operate in distribution, maintenance, and customer service.",
 "This example report demonstrates how an automated agent navigates real document",
 "formats without ingesting every page or relying on a keyword-only web snippet.",
 "Operational review","Distribution activity reflected a gradual expansion in customer orders.",
 "The maintenance division focused on inventory management and delivery efficiency.",
 "The company evaluates capital allocation using cash flow and working capital.",
 "Revenue is recognized after products are delivered or services are performed.",
 "Liquidity and working capital","Working capital is monitored throughout the financial reporting period.",
 "Management reviews receivable collection, supplier terms, and seasonal inventory.",
 "The balance sheet and related notes provide the definitive numerical information.",
 "Financial figures are shown in millions of US dollars unless stated otherwise.",
 "Reporting period","The statements compare the current 2026 reporting period against 2025.",
 "The illustrative values are not associated with any real company.",
 "This document is a controlled example, not a recommendation or investment report.",
 "Refer to the consolidated statement for the precise values of specific line items."
 ].map((line,i)=>text(48,640-i*23,line,i%6===0?12:10)),
 text(48,36,"Northstar Supply Co. | Sample report | 1",9)
].join("\n");
const rows=[
 ["Cash and cash equivalents","185","174"],["Short-term investments","92","86"],["Accounts receivable, net","260","230"],["Inventory","150","140"],["Prepaid expenses","37","31"],["Other current assets","146","99"],["Total current assets","870","760"],["Property, plant and equipment, net","460","438"],["Operating lease assets","96","89"],["Goodwill","125","125"],["Intangible assets","52","60"],["Deferred tax assets","28","26"],["Other noncurrent assets","42","40"],["Total assets","1,673","1,538"],["Accounts payable","172","151"],["Accrued expenses","98","94"],["Short-term borrowings","40","35"],["Current lease liabilities","25","23"],["Deferred revenue","29","24"],["Total current liabilities","364","327"],["Long-term debt","430","420"],["Long-term lease liabilities","71","66"],["Other liabilities","58","53"],["Total liabilities","923","866"],["Common stock","80","80"],["Additional paid-in capital","225","220"],["Retained earnings","445","372"],["Total equity","750","672"],["Total liabilities and equity","1,673","1,538"]
];
const page2=[
 text(48,744,"Consolidated statement of financial position",16),text(48,718,"USD in millions | illustrative fictional data",10),
 text(48,693,"December 31,",11),text(408,693,"2026",11),text(505,693,"2025",11),
 ...rows.flatMap(([label,a,b],i)=>[text(48,668-i*20,label),text(408,668-i*20,a),text(505,668-i*20,b)]),
 text(48,36,"Northstar Supply Co. | Sample report | 2",9)
].join("\n");
const page3=[
 text(48,744,"Notes to the illustrative financial statements",16),
 ...[
 "1. Basis of preparation","Amounts are shown in US dollars in millions. The reporting period is purely fictional.",
 "The purpose of this example is to test retrieval from a multi-page PDF document.",
 "2. Cash and cash equivalents","Cash balances include deposits available for general corporate purposes.",
 "Short-term investments are presented separately from cash equivalents.",
 "3. Revenue and expense recognition","Revenue is recognized when performance obligations are satisfied.",
 "Operating expenses include distribution, employee compensation, and administrative costs.",
 "The company reviews contract estimates and adjusts them as information becomes available.",
 "4. Working capital policy","Management evaluates payment terms, supplier lead times, and operational demand.",
 "The company uses its consolidated financial statement for specific balance sheet values.",
 "5. Equipment and facilities","Equipment assets are depreciated over their estimated useful lives.",
 "Maintenance expense is recognized as work is performed.",
 "6. Risk factors","Illustrative risk factors include market demand, supply constraints, and interest rates.",
 "This sample does not represent any actual business, security, or financial recommendation.",
 "7. Comparative presentation","The two columns in the statement reflect the reporting years listed in the header.",
 "Values should always be interpreted together with those years and the stated units."
 ].map((line,i)=>text(48,704-i*26,line,10)),
 text(48,36,"Northstar Supply Co. | Sample report | 3",9)
].join("\n");
let objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
for(const [i,stream] of [page1,page2,page3].entries()){
 const contentId=5+2*i;
 objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`);
 objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
}
let pdf="%PDF-1.4\n";const offsets=[0];
objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${o}\nendobj\n`});
const start=Buffer.byteLength(pdf);
pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
for(const x of offsets.slice(1))pdf+=`${String(x).padStart(10,"0")} 00000 n \n`;
pdf+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
fs.writeFileSync(require("node:path").join(__dirname,"..","public","sample-financial-report.pdf"),pdf);
