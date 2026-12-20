# Reading a coupon off a picture

SpendLog can look at a screenshot of a coupon or a card offer and add it for
you. It reads the picture with Gemini, using **your own Gemini API key** - the
one in Settings that also reads bills and answers questions. There is nothing
to install on the server.

The picture is sent to Google to be read. Without a key, the button to add
coupons from pictures stays hidden and coupons are typed in.

**A coupon read this way is marked for review.** A model that reads "20% off
up to ₹150" as "₹150 off" is wrong in a way you would not notice until you
were at a till with the wrong card out, so give each one a glance.

## Limits

- Up to 40 pictures at a time, read one after another in the background.
- A free Gemini key allows only so many requests a minute. SpendLog waits and
  tries again when it meets that limit. When the whole day's quota is gone, the
  pictures left over say so; pick them again later.

## When it is wrong

- **A percentage and its cap read as two discounts.** SpendLog refuses to keep
  both, so you will see one or the other; check which.
- **Dates in Indian order.** 04/08/26 is the 4th of August. The prompt says so,
  and a blurry photo can still fool it.

The fastest fix is usually a better picture: crop to the coupon, and use the
screenshot rather than a photo of a screen.

## In the code

`perks.vision.ts` is the only file that knows which model reads the picture.
`perks.extract.ts` holds the rules and checks what comes back.
