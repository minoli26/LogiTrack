"use strict";

/** Calendar date (YYYY-MM-DD) in the operating time zone, not in UTC. */
function businessDate(date = new Date(), timeZone = process.env.BUSINESS_TIMEZONE || "Asia/Colombo") {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date);
}

module.exports = { businessDate };
