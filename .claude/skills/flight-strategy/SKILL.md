---
name: flight-strategy
description: Find the cheapest flight strategy for a trip from live fares. Use when the user gives trip details (where from, where to, dates or a date range) and wants the cheapest way to fly, or types /flight-strategy. Compares nonstop vs one-stop, midweek vs weekend, nearby airports and two one-ways vs a round trip, then gives a booking window and three options (cheapest, best value, most convenient) with the site selling each one for the least.
---

# Flight strategy

The user gives trip details in a form like: "flying from [CITY] to [DESTINATION] between [DATE RANGE]", maybe with the number of travelers, cabin, bags or trip length. Work out the cheapest way to fly from **live fares**, then write the report described at the end.

## 1. Read the request

Take from what the user wrote:

- **Origin** city and **destination**.
- **Dates.** Either exact dates ("Mar 3–10") or a window plus a trip length ("a week, sometime Mar 1–20"). If they gave a window with no trip length, assume the trip spans the whole window and say so.
- **Travelers** (default 1 adult), **cabin** (default economy), **checked bags** (default: assume 1 checked bag per traveler for trips of 5 nights or more, none for shorter ones, and say which you assumed).

Ask a question only if origin, destination or dates are missing. Otherwise go ahead and state your assumptions in the report.

## 2. Pick the airports

- **Origin:** every commercial airport serving the origin metro. Use a metro alias where one exists (`X-NYC`, `X-LON`, `X-WAS`, `X-CHI`, `X-PAR`, …) or a comma-separated IATA list (`"JFK,EWR,LGA"`).
- **Destination (main):** the airport(s) of the destination city.
- **Nearby alternatives:** up to 4 airports within about **2 hours by ground** of the destination (for example Fort Lauderdale/Palm Beach for Miami; Oakland/San Jose for San Francisco; Burbank/Long Beach/Ontario for Los Angeles; Bergamo/Linate for Milan Malpensa). For each, note the ground time and a rough one-way transfer cost (train, bus, rideshare) for the whole party. If there is no airport within 2 hours, say so and skip that comparison.

## 3. Search, in as few calls as possible

Use Firecrawl's Alexandria provider `fiber-ai`. Put independent searches in **one** `alexandria_library_read` call (it accepts up to 20). Each search costs 20 Firecrawl credits, so a full run is about 8–11 searches (160–220 credits). Mention the count in the report.

Every search uses `sortBy: "price"`, plus `adults`, `children` and `travelClass` when they differ from the defaults. Trip shapes:

```json
{"flightType": "round_trip", "departureAirports": "X-NYC", "arrivalAirports": "LIS", "outboundDate": "2027-03-03", "returnDate": "2027-03-10"}
{"flightType": "one_way",    "departureAirports": "X-NYC", "arrivalAirports": "LIS", "outboundDate": "2027-03-03"}
```

**Batch A (one call):**

1. Round trip, main airports, requested dates, `maxStops: 1`. This gives the nonstop vs one-stop comparison plus `priceInsights`.
2. Round trip, origin to the **nearby alternative airports** as one comma list, same dates, `maxStops: 1`.
3. One-way outbound, main airports, `maxStops: 1`.
4. One-way return (destination → origin), main airports, `maxStops: 1`.
5. Midweek vs weekend, only if the dates can move (a window, or the user said they're flexible): one round trip leaving **Tue or Wed** and one leaving **Fri or Sun**, same trip length, both inside the window. Pick the pair whose dates differ least from the request. If the dates are fixed, skip these two searches and compare the departure weekdays already in the results instead.

**Batch B (one call):** `flights/booking-options` for the 2–3 finalists from step 4 (see "Booking sites" below). It needs a `bookingToken`. Round-trip results come back with `bookingToken: null`, so use the **one-way** itineraries from searches 3 and 4. Pass the same `trip` object as the search that returned the token.

Read results from `output.bestFlights` **and** `output.otherFlights` (one is often empty). Useful fields: `price` (round-trip results show the full round-trip price, but `segments` only list the outbound), `segments[].airlineName / flightNumber / departureAirport.localDateTime / legroom / aircraftModel / isOvernight`, `layovers[].durationMinutes / isOvernight`, `totalDurationMinutes`, `priceInsights.lowestPrice / priceLevel / typicalPriceRange / history`.

Booking-options records are large. Keep only `providerName`, `price` and `baggageDetails`. Ignore `bookingLink`, which is a Google redirect and can't be opened as a plain link.

If a search fails or returns nothing, say which comparison it affects and carry on with the rest.

## 4. Apply the rules

- **Nonstop vs one-stop:** compare the cheapest nonstop with the cheapest one-stop. Show a one-stop option **only if it saves $100 or more** per traveler for the round trip. Below that, say "the layover saves only $X, not worth it" and drop it. Flag layovers under 60 min (tight; under 90 min for international connections), over 5 h, or overnight.
- **Midweek vs weekend:** report the difference in dollars between the midweek pair and the weekend pair (or across departure days in the results).
- **Nearby airports:** an alternative counts only if its fare savings beat the ground transfer cost **both ways** for the whole party. Show the net saving and the extra hours.
- **Two one-ways vs round trip:** add the cheapest outbound and return one-ways and compare with the cheapest round trip on the same route and stop limit. Two one-ways can mix airlines. Say so, and note that a missed connection on one ticket isn't the other airline's problem.
- **Bags:** where `baggageDetails` shows a checked-bag fee and the traveler needs bags, compare prices **including** bag fees. A fare that includes a bag can beat a lower fare without one.
- Compare per traveler and for the whole party when there's more than one traveler.

## 5. Booking sites

From the booking options, name the site with the lowest price including bags for each finalist. Don't rely on general reputation for this. When the airline's own site ties or is within about $15, recommend booking direct, because changes, refunds and disruption handling are much easier. Name an online travel agency only when it's meaningfully cheaper, and add a one-line caution that changes go through the agency. Ignore obvious outliers (prices several times higher than the rest).

## 6. Booking window

Base this on the route's data first, then general patterns:

- `priceInsights.priceLevel` (low / typical / high) and where `lowestPrice` sits in `typicalPriceRange`.
- `priceInsights.history`: is the price flat, falling or rising over the last ~60 days, and was it lower recently? Give the low and when it was.
- General guidance: domestic US roughly **1–3 months** out, international roughly **2–6 months**, and add a month or two for peak season or holidays. Avoid the final 2–3 weeks, when fares usually jump.

Then give one recommendation in weeks: "book now", or "watch until about N weeks out". If the price is already low or typical and the trip is inside the usual window, say "book now". Say that this is a forecast, not a promise.

## 7. Write the report

Keep it skimmable. Use this order:

1. **Bottom line:** one or two sentences with the recommendation and price.
2. **Trip and assumptions:** airports searched, dates, travelers, bags assumed, and when fares were checked (fares change; date and time-stamp them).
3. **Comparisons:** a small table or bullets for each of the four comparisons, with dollar differences and the verdict (including "not worth it" verdicts).
4. **Three options**, each with airline and flight numbers, times, stops/layovers, total price (per traveler and for the party, with bags), and where to book it at that price:
   - **Cheapest overall:** lowest total including bags and ground transfers.
   - **Best value:** best price for comfort: nonstop or one short layover, sensible times, no overnight layover, decent legroom, usually within about 15% of the cheapest.
   - **Most convenient:** fastest door-to-door from the main airport at good times, whatever the price, with how much more it costs than the cheapest.
   If one flight wins two categories, say so instead of inventing a worse alternative.
5. **When to book:** the booking-window recommendation.
6. **Credits used:** number of searches.

Don't book anything or enter traveler or payment details. This skill only researches.
