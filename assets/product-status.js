export const isUnavailable = (product) => product?.status === "unavailable";
export const isTrackingError = (product) => product?.trackingStatus === "error" && !isUnavailable(product);
