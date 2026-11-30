// Operational reporting starts with the received opening balances, not imported history.
// Scoped to the parish: other institutions retain their own reporting periods.
export const registeredFrom = companyId => String(companyId??'')==='1785774088430'?'2026-08-01':'';
export const clampRegisteredDate = (value,floor) => floor&&(!value||value<floor)?floor:value;
export const isRegisteredMovement = (tx,floor) => !floor||String(tx?.date??'').slice(0,10)>=floor;
