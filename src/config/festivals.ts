// Festival dates for the timetable calendar: All India and Maharashtra, 2027 only.
// Sources: Maharashtra public holiday notification of 21 Dec 2026, the central government list and Drik Panchang.
// Add the next year's dates here and raise FESTIVAL_YEARS.
export type Festival = {
  date: string // YYYY-MM-DD
  name: string
  /** On Maharashtra's public holiday list. */
  holiday: boolean
  /** Depends on the moon, so the date can move by a day. */
  moon?: boolean
}

export const FESTIVAL_YEARS = [2027]

const holiday = (date: string, name: string): Festival => ({ date, name, holiday: true })
const moonHoliday = (date: string, name: string): Festival => ({ date, name, holiday: true, moon: true })
const festival = (date: string, name: string): Festival => ({ date, name, holiday: false })

export const FESTIVALS: Festival[] = [
  festival("2027-01-01", "New Year's Day"),
  festival("2027-01-14", "Lohri"),
  festival("2027-01-15", "Makar Sankranti"),
  holiday("2027-01-26", "Republic Day"),
  festival("2027-02-11", "Vasant Panchami"),
  holiday("2027-02-19", "Shivaji Maharaj Jayanti"),
  holiday("2027-03-06", "Maha Shivratri"),
  moonHoliday("2027-03-10", "Eid-ul-Fitr (Ramzan Eid)"),
  festival("2027-03-21", "Holika Dahan"),
  holiday("2027-03-22", "Holi (Dhulivandan)"),
  // The central government list has Holi one day after Maharashtra's.
  festival("2027-03-23", "Holi (central government list)"),
  holiday("2027-03-26", "Good Friday"),
  holiday("2027-04-07", "Gudi Padwa"),
  holiday("2027-04-14", "Dr. Ambedkar Jayanti"),
  holiday("2027-04-15", "Ram Navami"),
  holiday("2027-04-19", "Mahavir Jayanti"),
  festival("2027-04-20", "Hanuman Jayanti"),
  holiday("2027-05-01", "Maharashtra Day"),
  festival("2027-05-09", "Akshaya Tritiya"),
  moonHoliday("2027-05-17", "Bakri Eid (Eid-ul-Zuha)"),
  holiday("2027-05-20", "Buddha Purnima"),
  moonHoliday("2027-06-16", "Muharram"),
  festival("2027-07-05", "Rath Yatra"),
  festival("2027-07-14", "Ashadhi Ekadashi"),
  festival("2027-07-18", "Guru Purnima"),
  festival("2027-08-06", "Nag Panchami"),
  holiday("2027-08-15", "Independence Day"),
  holiday("2027-08-15", "Parsi New Year"),
  moonHoliday("2027-08-15", "Eid-e-Milad"),
  festival("2027-08-17", "Raksha Bandhan"),
  festival("2027-08-25", "Janmashtami"),
  holiday("2027-09-04", "Ganesh Chaturthi"),
  festival("2027-09-14", "Anant Chaturdashi (Ganesh Visarjan)"),
  festival("2027-09-30", "Navratri begins"),
  holiday("2027-10-02", "Gandhi Jayanti"),
  festival("2027-10-07", "Durga Ashtami"),
  festival("2027-10-08", "Maha Navami"),
  holiday("2027-10-09", "Dussehra"),
  festival("2027-10-18", "Karwa Chauth"),
  festival("2027-10-27", "Dhanteras"),
  festival("2027-10-28", "Naraka Chaturdashi"),
  holiday("2027-10-29", "Diwali (Lakshmi Pujan)"),
  holiday("2027-10-30", "Diwali (Balipratipada)"),
  holiday("2027-10-31", "Bhaubeej"),
  festival("2027-11-04", "Chhath Puja"),
  holiday("2027-11-14", "Guru Nanak Jayanti"),
  holiday("2027-12-25", "Christmas"),
]

export function festivalsOn(day: string): Festival[] {
  return FESTIVALS.filter((item) => item.date === day)
}

/** Festivals between two days (both included; no `to` = no end), only on these weekdays (0 = Sunday) if given. */
export function festivalsBetween(from: string, to = "", weekdays?: number[]): Festival[] {
  return FESTIVALS.filter((item) => item.date >= from && (!to || item.date <= to) &&
    (!weekdays || weekdays.includes(new Date(`${item.date}T00:00:00Z`).getUTCDay())))
}
