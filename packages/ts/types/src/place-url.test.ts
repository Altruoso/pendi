import { describe, expect, it } from "vitest";
import { isShortMapsLink, parseLocationUrl } from "./place-url.js";

describe("parseLocationUrl", () => {
  it("reads the !3d/!4d pin from an expanded Google place URL (not the viewport)", () => {
    const url =
      "https://www.google.com/maps/place/Cult+Gym,+Sector+70/@30.7099,76.6912,17z/" +
      "data=!3m1!4b1!4m6!3m5!1s0x390fee5f:0x1234!8m2!3d30.7046!4d76.7179!16s%2Fg%2F1";
    expect(parseLocationUrl(url)).toEqual({
      lat: 30.7046,
      lon: 76.7179,
      label: "Cult Gym, Sector 70",
    });
  });

  it("takes the LAST !3d/!4d pair when the blob repeats", () => {
    const url =
      "https://www.google.com/maps/dir//data=!4m2!3d11.1!4d22.2!4m2!3d30.7046!4d76.7179";
    expect(parseLocationUrl(url)).toMatchObject({ lat: 30.7046, lon: 76.7179 });
  });

  it("reads q=lat,lon dropped-pin links", () => {
    expect(
      parseLocationUrl("https://maps.google.com/?q=30.7046,76.7179"),
    ).toMatchObject({ lat: 30.7046, lon: 76.7179 });
    expect(
      parseLocationUrl("https://maps.google.com/?q=loc:30.7046,76.7179"),
    ).toMatchObject({ lat: 30.7046, lon: 76.7179 });
  });

  it("falls back to the @viewport when no pin exists", () => {
    expect(
      parseLocationUrl("https://www.google.com/maps/@30.7046,76.7179,15z"),
    ).toMatchObject({ lat: 30.7046, lon: 76.7179 });
  });

  it("returns a nameQuery for name-only Google place links", () => {
    expect(
      parseLocationUrl("https://www.google.com/maps/place/Cult+Gym+Sector+70"),
    ).toEqual({ label: "Cult Gym Sector 70", nameQuery: "Cult Gym Sector 70" });
  });

  it("reads Apple Maps ll= links with a name", () => {
    expect(
      parseLocationUrl(
        "https://maps.apple.com/?ll=30.7046,76.7179&name=Cult%20Gym",
      ),
    ).toEqual({ lat: 30.7046, lon: 76.7179, label: "Cult Gym" });
  });

  it("reads geo: URIs", () => {
    expect(parseLocationUrl("geo:30.7046,76.7179")).toEqual({
      lat: 30.7046,
      lon: 76.7179,
    });
    expect(parseLocationUrl("geo:0,0?q=30.7046,76.7179")).toEqual({
      lat: 30.7046,
      lon: 76.7179,
    });
  });

  it("reads OSM mlat/mlon and #map links", () => {
    expect(
      parseLocationUrl(
        "https://www.openstreetmap.org/?mlat=30.7046&mlon=76.7179",
      ),
    ).toEqual({ lat: 30.7046, lon: 76.7179 });
    expect(
      parseLocationUrl("https://www.openstreetmap.org/#map=17/30.7046/76.7179"),
    ).toEqual({ lat: 30.7046, lon: 76.7179 });
  });

  it("rejects junk, out-of-range coords, and non-map hosts", () => {
    expect(parseLocationUrl("not a url")).toBeNull();
    expect(parseLocationUrl("https://example.com/?q=30.7,76.7")).toBeNull();
    expect(parseLocationUrl("https://maps.google.com/?q=99,200")).toBeNull();
    expect(parseLocationUrl("ftp://maps.google.com/?q=30.7,76.7")).toBeNull();
  });
});

describe("isShortMapsLink", () => {
  it("allowlists only the known short-link hosts", () => {
    expect(isShortMapsLink("https://maps.app.goo.gl/AbCd123")).toBe(true);
    expect(isShortMapsLink("https://goo.gl/maps/AbCd123")).toBe(true);
    expect(isShortMapsLink("https://www.google.com/maps/place/X")).toBe(false);
    expect(isShortMapsLink("https://evil.example/redirect")).toBe(false);
  });
});
