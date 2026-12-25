import { socket } from '@/src/socket/socket';
import { injectRazorpayData } from '@/src/utils/razorpayInjector';
import { handlePaymentShouldStartLoadWithRequest, razorpayHTML } from '@/src/utils/razorpayTemplate';
import { Ionicons } from '@expo/vector-icons';
import { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { StackActions, useFocusEffect, useNavigation } from '@react-navigation/native';
// Removed unused CryptoJS import and client-side payment signing helper for security
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

import apiClient from '@/src/api/client';
import AppButton from '@/src/components/ui/AppButton';
import AppHeader from '@/src/components/ui/AppHeader';
import AppSearchBar from '@/src/components/ui/AppSearchbar';
import AppText from '@/src/components/ui/AppText';
import CalendarModal from '@/src/components/ui/CalendarModal';
import DateTimePicker from '@react-native-community/datetimepicker';

import { getAddressesAPI } from '@/src/api/auth';
import { BookingAPI } from '@/src/api/booking.api';
import { CouponAPI } from '@/src/api/coupon.api';
import { ServiceAPI } from '@/src/api/service.api';
import { useAuthContext } from '@/src/context/AuthContext';
import { useBooking } from '@/src/context/BookingContext';
import { useCartContext } from '@/src/context/CartContext';
import { useTheme } from '@/src/theme/useTheme';
import { BOOKING_TYPE } from '@/src/utils/enums/BookingType';
import { FEES } from '@/src/utils/enums/Fees';
import { getAddressFromCoords, getCurrentLocation } from '@/src/utils/location';
import { countUserBookings, extractNewUserOfferConfig, NewUserOfferConfig, resolveNewUserPricing } from '@/src/utils/newUserPricing';

import BookingModeSelector from '@/src/components/booking/BookingModeSelector';
import QuantitySelector from '@/src/components/booking/QuantitySelector';
import ScheduleSelector from '@/src/components/booking/ScheduleSelector';
import ServiceDescription from '@/src/components/booking/ServiceDescription';
import ServiceHeader from '@/src/components/booking/ServiceHeader';
import { AppTabsParamList } from '@/src/navigation/AppStack';
import { useRecurringStore } from '@/src/store/recurringStore';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { CheckoutPanel } from '@/src/features/homeHelper/CheckoutPanel';
import { checkoutBookingTab, checkoutRequest, confirmedCheckout, takeConfirmedCheckout } from '@/src/features/homeHelper/checkout';
import { availabilityError, bookingFlow, calendarDate, calendarKey, istDate, readPaymentMessage, regionSlug, selectedAvailableSlot } from '@/src/features/homeHelper/contract';
import { useActiveBookingScreen, useHomeHelperAvailability } from '@/src/features/homeHelper/useAvailability';
import { blockNewBooking } from '@/src/features/appUpdate/runtime';
import { useHomeHelperCheckout } from '@/src/features/homeHelper/useCheckout';
import { mapBookingToBookingItem } from '@/src/utils/mapBooking';

import { isComingSoon } from '@/src/utils/serviceStatus';

const canStartCheckout = () => !blockNewBooking();

type Nav = BottomTabNavigationProp<AppTabsParamList, 'BookingTab'>;

interface Props {
  route?: {
    params?: {
      serviceCategoryId?: string;
      serviceData?: any;
      selectedAddress?: any;
      fromMain?: boolean;
      recoveryOnly?: boolean;
      domainServiceId?: string;
    };
  };
}

interface ServiceCategory {
  _id: string;
  serviceCategoryName: string;
  price: number;
  originalPrice?: number;
  offerPrice?: number;
  durationInMinutes: number;
  servicecategoryImage?: string;
  description?: string;
  domainService?: string;
  bookingFlow?: 'legacy' | 'home_helper_v2';
  parentServiceName?: string;
  status?: string;
  newUserOffer?: NewUserOfferConfig;
  newUserPricing?: NewUserOfferConfig;
  newUserBookingLimit?: number;
  newUserPrice?: number;
  newUserDiscountPercent?: number;
  newUserDiscountAmount?: number;
}

const ServiceBookingScreen: React.FC<Props> = ({ route }) => {
  const { serviceCategoryId, serviceData, fromMain, domainServiceId, recoveryOnly } = route?.params || {};
  const { user, accessToken } = useAuthContext();
  const { theme } = useTheme();
  const styles = createStyles(theme);
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const safeTop = insets.top > 0 ? insets.top : (Platform.OS === 'android' ? (StatusBar.currentHeight || 28) : 20);
  const safeBottom = Math.max(insets.bottom, 12);
  const { bookings, upsertBooking, refreshBooking, refreshBookings, cancelBooking, updateBookingItem } = useBooking();
  const convenienceFee = FEES.CONVENIENCE_FEE;

  const { cartItems, totalPrice: cartTotalPrice, clearCart, removeFromCart } = useCartContext();
  const isCartCheckout = serviceCategoryId === 'cart';

  const filteredCartItems = React.useMemo(() => {
    if (!isCartCheckout) return [];
    if (!domainServiceId) return cartItems;
    return cartItems.filter(
      (item) =>
        (item.domainService?._id || item.domainService) === domainServiceId
    );
  }, [cartItems, isCartCheckout, domainServiceId]);

  const filteredCartTotalPrice = React.useMemo(() => {
    return filteredCartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  }, [filteredCartItems]);

  // State management
  const [category, setCategory] = useState<ServiceCategory | null>(() => {
    if (serviceData) {
      return {
        _id: serviceData._id,
        serviceCategoryName: serviceData.serviceCategoryName || serviceData.name,
        price: serviceData.offerPrice != null ? serviceData.offerPrice : (serviceData.price || 0),
        originalPrice: serviceData.originalPrice || serviceData.price,
        offerPrice: serviceData.offerPrice || serviceData.price,
        durationInMinutes: serviceData.durationInMinutes || 60,
        description: serviceData.description,
        servicecategoryImage: serviceData.servicecategoryImage || serviceData.servicecategroyImage || serviceData.serviceImage,
        domainService: serviceData.domainService,
        parentServiceName: serviceData.parentServiceName || serviceData.domainServiceName,
        status: serviceData.status,
        newUserOffer: serviceData.newUserOffer,
        newUserPricing: serviceData.newUserPricing,
        newUserBookingLimit: serviceData.newUserBookingLimit,
        newUserPrice: serviceData.newUserPrice,
        newUserDiscountPercent: serviceData.newUserDiscountPercent,
        newUserDiscountAmount: serviceData.newUserDiscountAmount,
      };
    }
    return null;
  });
  const [loading, setLoading] = useState(!serviceData && !isCartCheckout);
  const [booking, setBooking] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const [bookingMode, setBookingMode] = useState<'now' | 'schedule' | 'recurring'>('now');
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedTime, setSelectedTime] = useState<Date | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState<string>("");
  const [selectedSlotLabel, setSelectedSlotLabel] = useState<string>("");
  const [showCalendar, setShowCalendar] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [selectedAddress, setSelectedAddress] = useState<any>(null);
  const [savedAddresses, setSavedAddresses] = useState<any[]>([]);
  const [showAddressModal, setShowAddressModal] = useState(false);
  const [addressSearchQuery, setAddressSearchQuery] = useState("");
  const [locatingAddress, setLocatingAddress] = useState(false);
  const [addressRegionRestricted, setAddressRegionRestricted] = useState(false);
  const [newUserOfferConfig, setNewUserOfferConfig] = useState<NewUserOfferConfig | null>(null);
  const [backendUserBookingCount, setBackendUserBookingCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    if (!selectedAddress) {
      setAddressRegionRestricted(false);
      return;
    }
    const addrRegion = selectedAddress.city || selectedAddress.region || selectedAddress.area || '';
    const addrPincode = selectedAddress.pincode || selectedAddress.postalCode || '';
    const addrLat = selectedAddress.latitude ?? selectedAddress.location?.coordinates?.[1];
    const addrLng = selectedAddress.longitude ?? selectedAddress.location?.coordinates?.[0];

    if (!addrRegion && !addrPincode && (addrLat == null || addrLng == null)) {
      setAddressRegionRestricted(false);
      return;
    }

    ServiceAPI.getServicesAPI(addrRegion, addrPincode, addrLat, addrLng)
      .then((res) => {
        if (!active) return;
        const restricted = res?.isRegionRestricted !== undefined
          ? Boolean(res.isRegionRestricted)
          : (res?.isBookingAllowed === false);
        setAddressRegionRestricted(restricted);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [selectedAddress]);

  const isRegionAllowed =
    !addressRegionRestricted &&
    selectedAddress?.isRegionAllowed !== false &&
    selectedAddress?.regionAllowed !== false &&
    (selectedAddress ? true : (user?.isRegionAllowed !== false && user?.regionAllowed !== false));

  //referal code
  const [referralCode, setReferralCode] = useState("");
  const [referralDiscount, setReferralDiscount] = useState(0);
  const [checkingReferral, setCheckingReferral] = useState(false);

  // Coupon State
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<any>(null);
  const [discountAmount, setDiscountAmount] = useState(0);
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponError, setCouponError] = useState('');
  const [couponSuccess, setCouponSuccess] = useState('');

  // Payment Option & Simulation States
  const [paymentType, setPaymentType] = useState<'FULL' | 'ADVANCE'>('FULL');
  const [currentBookingId, setCurrentBookingId] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [paymentHtml, setPaymentHtml] = useState<string | null>(null);
  const [showWebViewModal, setShowWebViewModal] = useState(false);
  const [showPaymentSummarySheet, setShowPaymentSummarySheet] = useState(false);

  const userBookingCount = useMemo(
    () =>
      countUserBookings(
        bookings,
        backendUserBookingCount ?? (user as any)?.bookingCount ?? (user as any)?.totalBookings
      ),
    [bookings, backendUserBookingCount, user]
  );

  const effectiveNewUserConfig = useMemo<NewUserOfferConfig | null>(
    () => extractNewUserOfferConfig(category, newUserOfferConfig),
    [newUserOfferConfig, category]
  );

  const newUserPricing = useMemo(
    () =>
      resolveNewUserPricing(
        category?.price || 0,
        quantity,
        userBookingCount,
        effectiveNewUserConfig
      ),
    [category?.price, quantity, userBookingCount, effectiveNewUserConfig]
  );

  const effectiveSingleTotalPrice = newUserPricing.isEligible
    ? newUserPricing.totalPrice
    : (category?.price || 0) * quantity;

  const paymentModalTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (paymentModalTimer.current) clearTimeout(paymentModalTimer.current);
  }, []);

  const presentRazorpayModal = useCallback((html: string) => {
    setPaymentHtml(html);
    setShowPaymentSummarySheet(false);
    if (paymentModalTimer.current) clearTimeout(paymentModalTimer.current);
    paymentModalTimer.current = setTimeout(() => {
      if (isActive.current) {
        setShowWebViewModal(true);
      }
    }, Platform.OS === 'ios' ? 350 : 50);
  }, []);

  const screenActive = useActiveBookingScreen();
  const [v2Day, setV2Day] = useState<string>();
  const [v2Selection, setV2Selection] = useState<{ key: string; start: string }>();
  const v2Gateway = useRef<{ owner: string; orderId: string; received: boolean; open: boolean } | null>(null);
  const v2Opening = useRef(false);
  const isActive = useRef(screenActive);
  isActive.current = screenActive;
  const cartIds = JSON.stringify(filteredCartItems.map(item => item.serviceCategoryId));
  const [cartRouting, setCartRouting] = useState<{ key: string; homeIds?: string[]; failed?: boolean }>();
  const [routingRetry, setRoutingRetry] = useState(0);
  const [categoryRouteError, setCategoryRouteError] = useState<string>();
  useEffect(() => {
    if (!isCartCheckout || recoveryOnly || !screenActive) return;
    let current = true;
    const ids: string[] = JSON.parse(cartIds);
    Promise.all([...new Set(ids)].map(async id => ({ id, flow: bookingFlow((await ServiceAPI.getServiceCategoryByIdAPI(id)).bookingFlow) })))
      .then(routes => {
        if (!current) return;
        setCartRouting(routes.some(route => !route.flow)
          ? { key: cartIds, failed: true }
          : { key: cartIds, homeIds: routes.filter(route => route.flow === 'home_helper_v2').map(route => route.id) });
      })
      .catch(() => { if (current) setCartRouting({ key: cartIds, failed: true }); });
    return () => { current = false; };
  }, [cartIds, isCartCheckout, recoveryOnly, screenActive, routingRetry]);
  const cartRoute = cartRouting?.key === cartIds ? cartRouting : undefined;
  const cartPackage = filteredCartItems.find(item => cartRoute?.homeIds?.includes(item.serviceCategoryId));
  const routeReady = isCartCheckout ? !!cartRoute?.homeIds : !!category?.bookingFlow &&
    category._id.toLowerCase() === String(serviceCategoryId || serviceData?._id || '').toLowerCase();
  const routeError = isCartCheckout
    ? cartRoute?.failed ? 'Could not check booking options. Please try again.' : undefined
    : categoryRouteError;
  const packageId = recoveryOnly || !routeReady ? undefined : isCartCheckout ? cartPackage?.serviceCategoryId :
    category?.bookingFlow === 'home_helper_v2' ? category._id : undefined;
  const regionHint = selectedAddress ? regionSlug(selectedAddress.region || user?.region) : '';
  const longitude = selectedAddress?.longitude ?? selectedAddress?.location?.coordinates?.[0];
  const latitude = selectedAddress?.latitude ?? selectedAddress?.location?.coordinates?.[1];
  const addressKey = JSON.stringify([
    user?._id, selectedAddress?._id, latitude, longitude, selectedAddress?.line1,
    selectedAddress?.address, selectedAddress?.flatNo, selectedAddress?.apartmentName, selectedAddress?.floor,
    selectedAddress?.area, selectedAddress?.landmark, selectedAddress?.title, selectedAddress?.receiverPhone, selectedAddress?.receiverName,
  ]);
  const addressLine = selectedAddress?.line1 || selectedAddress?.address;
  const availability = useHomeHelperAvailability(screenActive, packageId, regionHint, bookingMode === 'schedule', v2Day, addressKey,
    addressLine, longitude, latitude, Number(isCartCheckout ? cartPackage?.durationInMinutes : category?.durationInMinutes) || undefined);
  const isV2 = Boolean(packageId);
  const selectedStart = v2Selection?.key === availability.queryKey
    ? selectedAvailableSlot(availability.slots || [], v2Selection.start)?.serviceStartsAt : undefined;
  useEffect(() => {
    if (!selectedStart) setV2Selection(undefined);
  }, [selectedStart, availability.queryKey]);
  useEffect(() => {
    if (isV2 && quantity > 1) setQuantity(1);
  }, [isV2, quantity]);

  const clearV2Slot = useCallback(() => {
    setV2Selection(undefined);
    availability.invalidate();
  }, [availability.invalidate]);
  const checkout = useHomeHelperCheckout(user?._id, accessToken, screenActive, clearV2Slot, canStartCheckout);
  const confirmed = confirmedCheckout(checkout.attempt, checkout.booking);
  const handedOffCheckout = useRef<string | undefined>(undefined);
  const checkedConfirmation = useRef<string | undefined>(undefined);
  const confirmedByRecovery = bookings.find(item => item._id === checkout.attempt?.bookingId &&
    item.capacityCheckout?.paymentState === 'CONFIRMED' && !item.capacityCheckout.cancellationState &&
    !item.capacityCheckout.refundState);
  useEffect(() => {
    if (!screenActive || checkout.busy || confirmed || !confirmedByRecovery ||
        checkedConfirmation.current === confirmedByRecovery._id) return;
    checkedConfirmation.current = confirmedByRecovery._id;
    void checkout.run('recover');
  }, [screenActive, checkout.busy, checkout.run, confirmed, confirmedByRecovery]);
  useEffect(() => {
    if (checkout.booking?._id) void refreshBooking(checkout.booking._id);
  }, [checkout.booking?._id, checkout.booking?.capacityCheckout.paymentState, refreshBooking]);
  const calendarMin = useMemo(() => isV2 ? calendarDate(availability.tomorrow) : new Date(Date.now() + 86400000),
    [isV2, availability.tomorrow]);
  const v2CalendarDate = useMemo(() => calendarDate(availability.date), [availability.date]);
  const calendarMax = useMemo(() => isV2 ? calendarDate(availability.lastDay) : undefined, [isV2, availability.lastDay]);

  // Load service on mount
  useEffect(() => {
    if (isCartCheckout) {
      setCategory({
        _id: 'cart',
        serviceCategoryName: filteredCartItems.map(item => item.serviceCategoryName).join(', '),
        price: filteredCartTotalPrice,
        durationInMinutes: filteredCartItems.reduce((sum, item) => sum + item.durationInMinutes, 0),
        description: 'Multi-service booking',
        domainService: domainServiceId || filteredCartItems[0]?.domainService?._id || filteredCartItems[0]?.domainService || '',
      });
      setLoading(false);
    } else if ((serviceCategoryId || serviceData?._id) && serviceCategoryId !== 'undefined' && serviceCategoryId !== 'null' && serviceCategoryId !== 'cart') {
      loadService();
    } else if (serviceData && !category) {
      const formattedCategory: ServiceCategory = {
        _id: serviceData._id,
        serviceCategoryName: serviceData.serviceCategoryName || serviceData.name,
        price: serviceData.offerPrice != null ? serviceData.offerPrice : (serviceData.price || 0),
        originalPrice: serviceData.originalPrice || serviceData.price,
        offerPrice: serviceData.offerPrice || serviceData.price,
        durationInMinutes: serviceData.durationInMinutes || 60,
        description: serviceData.description,
        servicecategoryImage: serviceData.servicecategoryImage || serviceData.servicecategroyImage || serviceData.serviceImage,
        domainService: serviceData.domainService,
        status: serviceData.status,
      };
      setCategory(formattedCategory);
      setLoading(false);
    } else {
      setLoading(false);
    }
  }, [serviceCategoryId, serviceData?._id, isCartCheckout, filteredCartItems, filteredCartTotalPrice, domainServiceId]);

  const pickDefaultAddress = (list: any[]) => {
    if (!Array.isArray(list) || list.length === 0) return null;
    const defaultAddress = list.find((a: any) => a.isDefault) || list[0];
    if (
      defaultAddress &&
      (defaultAddress.line1 || defaultAddress.address) &&
      defaultAddress.line1 !== "Current Location"
    ) {
      return defaultAddress;
    }
    return null;
  };

  const loadSavedAddressesList = async () => {
    try {
      const raw = await AsyncStorage.getItem('gigiman_saved_addresses');
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list) && list.length > 0) {
          setSavedAddresses(list);
        }
      }
      const res = await getAddressesAPI().catch(() => null);
      if (res?.data?.addresses && Array.isArray(res.data.addresses) && res.data.addresses.length > 0) {
        const formattedAddresses = res.data.addresses.map((a: any) => ({
          ...a,
          id: a._id || a.id,
          _id: a._id || a.id,
          line1: a.address || a.line1 || '',
          address: a.address || a.line1 || '',
          latitude: a.location?.coordinates?.[1] ?? a.latitude,
          longitude: a.location?.coordinates?.[0] ?? a.longitude,
        }));
        setSavedAddresses(formattedAddresses);
        await AsyncStorage.setItem('gigiman_saved_addresses', JSON.stringify(formattedAddresses));
        if (!route?.params?.selectedAddress) {
          const defaultAddress = pickDefaultAddress(formattedAddresses);
          if (defaultAddress) {
            setSelectedAddress((prev: any) => prev || defaultAddress);
          }
        }
      }
    } catch {
      // Ignore storage/network errors when loading saved addresses
    }
  };

  useFocusEffect(
    React.useCallback(() => {
      if (route?.params?.selectedAddress) {
        setSelectedAddress(route.params.selectedAddress);
      }
      if (!recoveryOnly) loadSavedAddressesList();
    }, [route?.params?.selectedAddress, recoveryOnly])
  );

  useEffect(() => {
    if (!recoveryOnly && !route?.params?.selectedAddress) {
      loadDefaultAddress();
    }
  }, [route?.params?.selectedAddress, recoveryOnly]);

  const loadDefaultAddress = async () => {
    try {
      if (route?.params?.selectedAddress) return;
      const raw = await AsyncStorage.getItem('gigiman_saved_addresses');
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list) && list.length > 0) {
          setSavedAddresses(list);
          const defaultAddress = pickDefaultAddress(list);
          if (defaultAddress) {
            setSelectedAddress((prev: any) => prev || defaultAddress);
          }
        }
      }
    } catch {
      // Failed loading address
    }
  };

  const handleUseCurrentLocation = async () => {
    try {
      setLocatingAddress(true);
      const location = await getCurrentLocation();
      const resolvedAddress = await getAddressFromCoords(location.latitude, location.longitude);

      // Navigate to AddEditAddress to add mandatory Flat/House No, Building Name & optional fields
      navigation.navigate("AddEditAddress", {
        selectMode: true,
        initialLocation: {
          address: resolvedAddress,
          latitude: location.latitude,
          longitude: location.longitude,
        },
        serviceCategoryId: serviceCategoryId || category?._id,
        serviceData: category || serviceData,
        domainServiceId,
        fromMain,
      });
    } catch (err: any) {
      console.warn("Location Error:", err);
      Alert.alert("Location Error", err?.message || "Unable to get current location. Please ensure location permissions are enabled.");
    } finally {
      setLocatingAddress(false);
    }
  };

  const handleSelectSavedAddress = (addr: any) => {
    setSelectedAddress(addr);
    setShowAddressModal(false);
  };

  const handleOpenAddAddress = () => {
    setShowAddressModal(false);
    navigation.navigate("MapPinLocation", {
      selectMode: true,
      serviceCategoryId: serviceCategoryId || category?._id,
      serviceData: category || serviceData,
      domainServiceId,
      fromMain,
    });
  };

  const handleEditAddressItem = (addr: any) => {
    setShowAddressModal(false);
    navigation.navigate("AddEditAddress", {
      selectMode: true,
      addressId: addr._id || addr.id,
      address: addr,
      initialLocation: {
        address: addr.line1 || addr.address,
        latitude: addr.latitude || addr.location?.coordinates?.[1],
        longitude: addr.longitude || addr.location?.coordinates?.[0],
      },
      serviceCategoryId: serviceCategoryId || category?._id,
      serviceData: category || serviceData,
      domainServiceId,
      fromMain,
    });
  };


  const loadService = useCallback(async () => {
    const categoryId = serviceCategoryId || serviceData?._id;
    if (!categoryId || categoryId === 'undefined' || categoryId === 'null' || categoryId === 'cart') {
      return;
    }
    try {
      setLoading(true);
      setCategoryRouteError(undefined);
      const res = await ServiceAPI.getServiceCategoryByIdAPI(categoryId);
      const flow = bookingFlow(res?.bookingFlow);
      if (!flow || !res?.serviceCategory) throw new Error('Booking route unavailable');
      if (res?.serviceCategory) {
        setCategory({ ...res.serviceCategory, parentServiceName: res.serviceName, domainService: res.domainServiceId, bookingFlow: flow });
      }
      const offerCfg: NewUserOfferConfig | null = extractNewUserOfferConfig(
        res?.serviceCategory,
        extractNewUserOfferConfig(res)
      );
      setNewUserOfferConfig(offerCfg);
      if (typeof res?.userBookingCount === 'number') {
        setBackendUserBookingCount(res.userBookingCount);
      }
    } catch (err) {
      setCategoryRouteError(availabilityError(err));
      if (serviceData) {
        const formattedCategory: ServiceCategory = {
          _id: serviceData._id,
          serviceCategoryName: serviceData.serviceCategoryName || serviceData.name,
          price: serviceData.offerPrice != null ? serviceData.offerPrice : (serviceData.price || 0),
          originalPrice: serviceData.originalPrice || serviceData.price,
          offerPrice: serviceData.offerPrice || serviceData.price,
          durationInMinutes: serviceData.durationInMinutes || 60,
          description: serviceData.description,
          servicecategoryImage: serviceData.servicecategoryImage || serviceData.servicecategroyImage || serviceData.serviceImage,
          domainService: serviceData.domainService,
          status: serviceData.status,
        };
        setCategory(formattedCategory);
      }
    } finally {
      setLoading(false);
    }
  }, [serviceCategoryId, serviceData, domainServiceId]);

  const handleQuantityIncrease = useCallback(() => {
    if (isV2) return;
    setQuantity((prev) => Math.min(prev + 1, 10));
  }, [isV2]);

  const handleQuantityDecrease = useCallback(() => {
    setQuantity((prev) => Math.max(prev - 1, 1));
  }, []);

  const handleApplyReferral = () => {

    if (!referralCode) {
      Alert.alert("Enter referral code");
      return;
    }

    // Temporary logic
    if (!category) {
      Alert.alert("Service Error", "Service details not found");
      return;
    }
    const price = effectiveSingleTotalPrice;
    const discount = price * 0.05;

    setReferralDiscount(discount);

    Alert.alert("Referral Applied", `You saved ₹${discount.toFixed(0)}`);
  };

  const applyCoupon = async () => {
    if (!couponCode.trim()) {
      setCouponError('Please enter a coupon code');
      return;
    }

    if (!category) return;

    try {
      setCouponLoading(true);
      setCouponError('');
      setCouponSuccess('');

      const cartTotal = effectiveSingleTotalPrice;
      const res = await CouponAPI.validateCoupon(couponCode, cartTotal);

      if (res.success) {
        setAppliedCoupon(res.coupon);
        setDiscountAmount(res.discountAmount || 0);
        setCouponSuccess(`Coupon applied! Saved ₹${res.discountAmount || 0}`);
      }
    } catch (err: any) {
      setCouponError(err.response?.data?.message || 'Invalid coupon code');
      setAppliedCoupon(null);
      setDiscountAmount(0);
    } finally {
      setCouponLoading(false);
    }
  };

  const removeCoupon = () => {
    setCouponCode('');
    setAppliedCoupon(null);
    setDiscountAmount(0);
    setCouponSuccess('');
    setCouponError('');
  };

  const resetPaymentFields = useCallback(() => {
    setCurrentBookingId(null);
    setPaymentHtml(null);
    setPaying(false);
  }, []);

  const closeV2Payment = useCallback(() => {
    if (v2Gateway.current) v2Gateway.current.open = false;
    setShowWebViewModal(false);
    resetPaymentFields();
  }, [resetPaymentFields]);

  useEffect(() => {
    if (!screenActive || checkout.busy) return;
    const tabs = navigation.getParent();
    if (!tabs) return;
    const booking = takeConfirmedCheckout(handedOffCheckout, checkout.attempt, confirmed);
    if (!booking) return;
    const item = mapBookingToBookingItem(booking);
    closeV2Payment();
    upsertBooking(item, true);
    void refreshBooking(item._id, true);
    void refreshBookings();
    const stack = navigation.getState();
    const leaveCheckout = stack.index > 0 ? StackActions.popToTop() : StackActions.replace('MainServiceScreen');
    navigation.dispatch({ ...leaveCheckout, target: stack.key });
    tabs.navigate('BookingTab', { screen: 'BookingsMain', params: {
      activeTab: checkoutBookingTab(item.status), checkoutBookingId: item._id,
    } });
  }, [screenActive, checkout.busy, checkout.attempt, confirmed, closeV2Payment, navigation, upsertBooking, refreshBooking, refreshBookings]);

  const openV2Payment = async (selection?: Parameters<typeof checkout.run>[1]) => {
    if (!user?._id || v2Opening.current || v2Gateway.current?.open) return;
    v2Opening.current = true;
    try {
      const result = await checkout.run(selection ? 'start' : 'pay', selection);
      if (!result || !isActive.current) return;
      const { order } = result;
      v2Gateway.current = { owner: user._id, orderId: order.orderId, open: true, received: false };
      const html = injectRazorpayData({
        htmlTemplate: razorpayHTML,
        keyId: order.keyId,
        orderId: order.orderId,
        amountPaise: order.amount,
        currency: order.currency,
        serviceName: 'Home Helper',
        serverTotalOnly: true,
        paymentType: 'FULL',
        prefillName: user?.fullName,
        prefillEmail: user?.email,
        prefillContact: user?.phone,
      });
      presentRazorpayModal(html);
    } finally {
      v2Opening.current = false;
    }
  };

  const cancelUnpaidBookingOnPaymentAbort = async (bookingId: string | null, reason: string) => {
    if (!bookingId) return;
    try {
      const res = await BookingAPI.cancelBooking(bookingId, reason);
      if (socket && socket.connected) {
        socket.emit("user-cancel-booking", {
          bookingId,
          reason,
          cancelReason: reason,
        });
      }
      cancelBooking(bookingId, reason);
      if (res?.booking) {
        updateBookingItem(bookingId, mapBookingToBookingItem(res.booking));
      }
    } catch (err) {
      console.warn("Payment abort booking cancel API error:", err);
      if (socket && socket.connected) {
        socket.emit("user-cancel-booking", {
          bookingId,
          reason,
          cancelReason: reason,
        });
      }
      cancelBooking(bookingId, reason);
    }
  };

  const handleCloseRazorpayModal = () => {
    if (v2Gateway.current) {
      closeV2Payment();
      void checkout.run('recover');
      return;
    }
    Alert.alert(
      "Cancel Payment?",
      "Closing the payment screen will cancel your booking request.",
      [
        { text: "Continue Payment", style: "cancel" },
        {
          text: "Cancel Booking",
          style: "destructive",
          onPress: () => {
            const bookingIdToCancel = currentBookingId;
            setShowWebViewModal(false);
            resetPaymentFields();
            void cancelUnpaidBookingOnPaymentAbort(
              bookingIdToCancel,
              "Payment not completed (checkout closed by user)"
            );
          }
        }
      ]
    );
  };

  const handleWebViewMessage = async (event: any, gateway: typeof v2Gateway.current) => {
    if (gateway) {
      if (gateway !== v2Gateway.current || gateway.owner !== user?._id || gateway.received) return;
      const evidence = readPaymentMessage(event.nativeEvent.data, gateway.orderId);
      if (!evidence) return;
      if (evidence === 'dismissed') {
        if (!gateway.open) return;
        closeV2Payment();
        void checkout.run('recover');
        return;
      }
      gateway.received = true;
      closeV2Payment();
      await checkout.run('verify', undefined, evidence);
      return;
    }
    try {
      const data = JSON.parse(event.nativeEvent.data);

      if (!data.success) {
        const rawReason = typeof data.reason === "string" ? data.reason.trim() : "";
        const isDismissed = rawReason === "dismissed";
        const cancelReason = isDismissed
          ? "Payment not completed (cancelled in Razorpay checkout)"
          : rawReason
            ? `Payment failed: ${rawReason}`
            : "Payment not completed";
        const bookingIdToCancel = currentBookingId;
        Alert.alert(
          "Payment Cancelled",
          isDismissed
            ? "Payment was cancelled before completion. Your booking has been cancelled."
            : cancelReason
        );
        setShowWebViewModal(false);
        resetPaymentFields();
        await cancelUnpaidBookingOnPaymentAbort(bookingIdToCancel, cancelReason);
        return;
      }

      // 1. Send payment success details to backend
      const successRes = await apiClient.post('/booking/payment/success', {
        bookingId: currentBookingId,
        paymentMethod: "RAZORPAY",
        razorpayOrderId: data.razorpay_order_id,
        razorpayPaymentId: data.razorpay_payment_id,
        razorpaySignature: data.razorpay_signature,
      });

      if (successRes.data?.success) {
        // 2. Perform booking success local state updates
        const bookingPrice = isCartCheckout ? filteredCartTotalPrice : effectiveSingleTotalPrice;
        const finalPriceWithoutFee = bookingPrice - discountAmount;
        const finalPrice = finalPriceWithoutFee + convenienceFee;
        const isScheduled = bookingMode === 'schedule';
        const scheduleDateTime = isScheduled && selectedDate && selectedTime
          ? new Date(
            selectedDate.getFullYear(),
            selectedDate.getMonth(),
            selectedDate.getDate(),
            selectedTime.getHours(),
            selectedTime.getMinutes()
          )
          : null;

        upsertBooking({
          _id: currentBookingId!,
          serviceCategoryName: category?.serviceCategoryName || "Cart Checkout",
          address: selectedAddress?.line1 || "Current Location",
          status: isScheduled ? 'scheduled' : 'searching',
          totalPrice: finalPrice,
          isScheduled: isScheduled,
          ...(isScheduled && scheduleDateTime ? { scheduleDateTime: scheduleDateTime.toISOString() } : {}),
          paymentType,
          advanceAmount: paymentType === 'ADVANCE' ? Math.round(finalPriceWithoutFee * 0.18) + convenienceFee : finalPrice,
          remainingAmount: paymentType === 'ADVANCE' ? Math.round(finalPriceWithoutFee * 0.82) : 0,
        });

        if (isCartCheckout) {
          if (domainServiceId) {
            await Promise.all(
              filteredCartItems.map(item => removeFromCart(item.serviceCategoryId, true))
            ).catch(() => {});
          } else {
            clearCart();
          }
        }

        setShowWebViewModal(false);
        resetPaymentFields();

        if (isScheduled) {
          navigation.navigate("BookingTab", {
            screen: "BookingsMain",
            params: { activeTab: "upcoming" }
          } as any);
        } else {
          navigation.navigate('BookingTab', {
            screen: 'Searching',
            params: { bookingId: currentBookingId },
          } as any);
        }
      } else {
        throw new Error(successRes.data?.message || "Failed to confirm payment on backend");
      }
    } catch {
      const id = currentBookingId;
      if (id) void refreshBooking(id, true);
      Alert.alert('Payment status', 'Check your booking for the latest payment status before trying again.', [
        { text: 'Close', style: 'cancel' },
        ...(id ? [{
          text: 'View booking',
          onPress: () => navigation.navigate('BookingTab', { screen: 'BookingDetails', params: { bookingId: id } } as any),
        }] : []),
      ]);
      setShowWebViewModal(false);
      resetPaymentFields();
    }
  };

  const handleBookNow = async () => {
    if (booking || paying || checkout.busy || confirmed || handedOffCheckout.current || v2Opening.current) return;
    if (!checkout.ready || checkout.attempt) {
      Alert.alert('Checkout status', 'Check the saved checkout before starting another booking.');
      return;
    }
    if (blockNewBooking()) return;
    const isRegionAllowedLocal =
      !addressRegionRestricted &&
      selectedAddress?.isRegionAllowed !== false &&
      selectedAddress?.regionAllowed !== false &&
      (selectedAddress ? true : (user?.isRegionAllowed !== false && user?.regionAllowed !== false));

    if (!isRegionAllowedLocal) {
      Alert.alert('Booking Unavailable', 'This service is not available in your region.');
      return;
    }

    if (isComingSoon(category?.status)) {
      Alert.alert('Coming Soon', 'This service is coming soon and cannot be booked yet.');
      return;
    }

    if (!user?._id) {
      Alert.alert('Login Required', 'Please login to book a service');
      return;
    }

    if (!category) {
      Alert.alert('Service Error', 'Service details not found');
      return;
    }

    if (!routeReady) {
      Alert.alert('Booking unavailable', 'Could not check booking options. Please try again.');
      return;
    }

    if (!isV2 && bookingMode === 'schedule') {
      if (!selectedDate || !selectedTime) {
        Alert.alert(
          'Schedule Required',
          'Please select both date and time for scheduled booking'
        );
        return;
      }

      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const chosenDate = new Date(selectedDate);
      chosenDate.setHours(0, 0, 0, 0);

      if (chosenDate.getTime() <= today.getTime()) {
        Alert.alert(
          'Invalid Date',
          'Scheduled bookings must be booked at least one day (24 hours) in advance. Please select tomorrow or a later date.'
        );
        return;
      }
    }

    if (!selectedAddress || !selectedAddress.flatNo || !selectedAddress.apartmentName) {
      Alert.alert(
        "Address Details Required",
        "Please add your House/Flat No. and Building Name to complete your booking address.",
        [
          {
            text: "Add Details",
            onPress: () => {
              navigation.navigate("AddEditAddress", {
                selectMode: true,
                address: selectedAddress,
                initialLocation: selectedAddress ? {
                  address: selectedAddress.line1 || selectedAddress.address,
                  latitude: selectedAddress.latitude,
                  longitude: selectedAddress.longitude,
                } : undefined,
                serviceCategoryId: serviceCategoryId || category?._id,
                serviceData: category || serviceData,
                domainServiceId,
                fromMain,
              });
            }
          },
          { text: "Cancel", style: "cancel" }
        ]
      );
      return;
    }

      if (isV2) {
        const mode = availability.effectiveMode;
        const date = availability.date;
        if (!packageId || !selectedStart || availability.state !== 'ready' ||
          (mode === 'instant' ? date !== istDate() : date < istDate(1) || date > istDate(6))) {
          clearV2Slot();
          Alert.alert('Select a time', 'Choose an available Home Helper start time.');
          return;
        }
        if (isCartCheckout && (filteredCartItems.length !== 1 || cartPackage?.quantity !== 1 || !cartPackage._id)) {
          Alert.alert('Check your cart', 'Select exactly one Home Helper package at quantity one.');
          return;
        }
        if (quantity !== 1 || (!isCartCheckout && !category.serviceCategoryName)) {
          Alert.alert('Check booking details', 'Select one package and a valid service address.');
          return;
        }
      }

      setShowPaymentSummarySheet(true);
    };

  const handleConfirmAndPay = async () => {
    if (booking || paying || checkout.busy || v2Opening.current || !category || !user?._id || !selectedAddress) return;
    if (blockNewBooking()) {
      setShowPaymentSummarySheet(false);
      return;
    }

    try {
      setBooking(true);

      const coordinates = [
        selectedAddress.longitude,
        selectedAddress.latitude,
      ];

      const addressParts = [
        selectedAddress.flatNo ? `Flat/House ${selectedAddress.flatNo}` : null,
        selectedAddress.floor ? `Floor ${selectedAddress.floor}` : null,
        selectedAddress.apartmentName || null,
        selectedAddress.landmark ? `Near ${selectedAddress.landmark}` : null,
        selectedAddress.area || selectedAddress.line1 || selectedAddress.address,
      ].filter(Boolean);

      const addressText = addressParts.length > 0 ? addressParts.join(", ") : (selectedAddress.line1 || selectedAddress.address);

      if (isV2) {
        const mode = availability.effectiveMode;
        const date = availability.date;
        if (!packageId || !selectedStart || availability.state !== 'ready' ||
          (istDate(0, Date.parse(selectedStart)) !== date || (mode === 'instant' ? date !== istDate() : date < istDate(1) || date > istDate(6)))) {
          clearV2Slot();
          Alert.alert('Select a time', 'Choose an available Home Helper start time.');
          return;
        }
        if (isCartCheckout && (filteredCartItems.length !== 1 || cartPackage?.quantity !== 1 || !cartPackage._id)) {
          Alert.alert('Check your cart', 'Select exactly one Home Helper package at quantity one.');
          return;
        }
        if (quantity !== 1 || !addressText || (!isCartCheckout && !category.serviceCategoryName)) {
          Alert.alert('Check booking details', 'Select one package and a valid service address.');
          return;
        }
        await openV2Payment({
          query: { region: availability.region, serviceCategoryId: packageId, mode, date },
          cartLineId: isCartCheckout ? cartPackage?._id : undefined,
          request: checkoutRequest({
            address: addressText,
            coordinates: Number.isFinite(longitude) && Number.isFinite(latitude) ? [longitude, latitude] : undefined,
            addressTitle: selectedAddress.title || '',
            addressDetails: {
              flatNo: selectedAddress.flatNo, floor: selectedAddress.floor || '',
              apartmentName: selectedAddress.apartmentName, landmark: selectedAddress.landmark || '',
              area: selectedAddress.area || selectedAddress.line1 || selectedAddress.address || '',
              receiverPhone: selectedAddress.receiverPhone || '', receiverName: selectedAddress.receiverName || '',
              title: selectedAddress.title || '',
            },
            couponCode: appliedCoupon?.code,
          }, mode, selectedStart, isCartCheckout ? undefined : category.serviceCategoryName, domainServiceId, packageId),
        });
        return;
      }

      const scheduleDateTime =
        bookingMode === 'schedule'
          ? new Date(
            selectedDate!.getFullYear(),
            selectedDate!.getMonth(),
            selectedDate!.getDate(),
            selectedTime!.getHours(),
            selectedTime!.getMinutes()
          )
          : null;

      const payload: any = {
        userId: user._id,
        address: addressText,
        addressTitle: selectedAddress?.title || "",
        addressDetails: selectedAddress ? {
          flatNo: selectedAddress.flatNo || "",
          floor: selectedAddress.floor || "",
          apartmentName: selectedAddress.apartmentName || "",
          landmark: selectedAddress.landmark || "",
          area: selectedAddress.area || selectedAddress.line1 || selectedAddress.address || "",
          receiverPhone: selectedAddress.receiverPhone || "",
          receiverName: selectedAddress.receiverName || "",
          title: selectedAddress.title || "",
        } : undefined,
        coordinates: coordinates,
        paymentType: paymentType,
        convenienceFee: convenienceFee,
        slotId: selectedSlotId || undefined,
        slotLabel: selectedSlotLabel || undefined,
      };


      if (!isCartCheckout) {
        payload.serviceCategoryName = category.serviceCategoryName;
        payload.domainService = category.domainService;
        payload.serviceCount = quantity;
      } else if (domainServiceId) {
        payload.domainServiceId = domainServiceId;
      }

      if (scheduleDateTime) {
        payload.isScheduled = true;
        payload.scheduleDateTime = scheduleDateTime;
        payload.bookingType = BOOKING_TYPE.SCHEDULED;
      }

      if (appliedCoupon) {
        payload.couponCode = appliedCoupon.code;
      }

      const res = await apiClient.post(
        scheduleDateTime ? '/booking/schedule' : '/booking/auto-assign',
        payload
      );

      const booking = res.data?.booking ?? null;
      const bookingId =
        booking?._id ?? res.data?.bookingId ?? null;

      if (!bookingId) {
        throw new Error("Booking ID not returned from server");
      }

      const bookingPrice = isCartCheckout ? filteredCartTotalPrice : effectiveSingleTotalPrice;

      v2Gateway.current = null;
      setCurrentBookingId(bookingId);

      // Directly create Razorpay order and open checkout
      setPaying(true);
      const orderRes = await apiClient.post(`/booking/createorder/${bookingId}`, { paymentType, convenienceFee });
      const { keyId, orderId, amount } = orderRes.data || {};
      if (!keyId || !orderId || !(Number(amount) > 0)) {
        throw new Error("Invalid Razorpay order returned from server");
      }

      const html = injectRazorpayData({
        htmlTemplate: razorpayHTML,
        keyId,
        amountPaise: amount,
        orderId,
        serviceName: isCartCheckout ? "Cart Checkout" : category.serviceCategoryName,
        itemTotal: bookingPrice,
        convenienceFee: convenienceFee,
        discountAmount: discountAmount,
        paymentType: paymentType,
        description: `${isCartCheckout ? "Cart Booking" : category.serviceCategoryName} (Convenience Fee: ₹${convenienceFee})`,
        prefillName: user?.fullName,
        prefillEmail: user?.email,
        prefillContact: user?.phone,
      });

      presentRazorpayModal(html);
    } catch (err: any) {
      console.error('Booking error:', err);
      let errorMsg = 'Please try again';
      if (err?.response?.data?.message) {
        errorMsg = err.response.data.message;
      } else if (err?.message) {
        if (err.message.toLowerCase().includes("location")) {
          errorMsg = "Please turn ON the location";
        } else {
          errorMsg = err.message;
        }
      }
      Alert.alert(
        'Booking Failed',
        errorMsg
      );
      setPaying(false);
    } finally {
      setBooking(false);
    }
  };

  const handleBack = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('MainServiceScreen');
    }
  }, [navigation]);

  const gatewaySession = v2Gateway.current;
  const paymentModal = (
      <Modal
        visible={showWebViewModal}
        animationType="slide"
        transparent={false}
        onRequestClose={handleCloseRazorpayModal}
      >
        <View style={{ flex: 1, backgroundColor: "#ffffff" }}>
          <View style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingHorizontal: 16,
            paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 28) + 8 : (insets.top || 16) + 8,
            paddingBottom: 14,
            backgroundColor: '#ffffff',
            borderBottomWidth: 1,
            borderBottomColor: '#e2e8f0'
          }}>
            <AppText weight="bold" size="body" style={{ color: '#0F172A', fontSize: 16 }}>Secure Razorpay Checkout</AppText>
            <TouchableOpacity
              onPress={handleCloseRazorpayModal}
              style={{ padding: 6 }}
            >
              <Ionicons name="close" size={24} color="#0F172A" />
            </TouchableOpacity>
          </View>
          {paymentHtml && (
            <WebView
              originWhitelist={["*"]}
              source={{ html: paymentHtml, baseUrl: "https://api.razorpay.com" }}
              javaScriptEnabled={true}
              domStorageEnabled={true}
              onMessage={event => { void handleWebViewMessage(event, gatewaySession); }}
              onShouldStartLoadWithRequest={handlePaymentShouldStartLoadWithRequest}
              javaScriptCanOpenWindowsAutomatically={true}
              setSupportMultipleWindows={false}
              allowsInlineMediaPlayback={true}
              mediaPlaybackRequiresUserAction={false}
              sharedCookiesEnabled={true}
              thirdPartyCookiesEnabled={true}
              mixedContentMode="always"
              startInLoadingState={true}
              renderLoading={() => (
                <View style={{ ...StyleSheet.absoluteFillObject, justifyContent: "center", alignItems: "center", backgroundColor: '#ffffff' }}>
                  <ActivityIndicator size="large" color="#f97316" />
                </View>
              )}
            />
          )}
        </View>
      </Modal>
  );

  const checkoutPanel = !confirmed && (recoveryOnly || checkout.attempt || checkout.error) && (
    <CheckoutPanel
      attempt={checkout.attempt}
      booking={checkout.booking}
      busy={checkout.busy}
      error={checkout.error}
      onRefresh={() => { void checkout.run('recover'); }}
      onPay={() => { void openV2Payment(); }}
      onCancel={() => Alert.alert('Request cancellation?', 'Your payment status will be checked before cancellation completes.', [
        { text: 'Keep booking', style: 'cancel' },
        { text: 'Request cancellation', onPress: () => { void checkout.run('cancel'); } },
      ])}
      onDetails={serverBooking => {
        upsertBooking(mapBookingToBookingItem(serverBooking));
        navigation.navigate('BookingTab', { screen: 'BookingDetails', params: { bookingId: serverBooking._id } });
      }}
      onAcknowledge={() => { void checkout.run('acknowledge'); }}
    />
  );

  if (recoveryOnly) return (
    <View style={[styles.safe, { paddingTop: safeTop, paddingBottom: safeBottom }]}>
      <AppHeader showBack onBackPress={handleBack} title="Home Helper Checkout" />
      <ScrollView>{checkoutPanel}</ScrollView>
      {paymentModal}
    </View>
  );

  // Loading state
  if (loading) {
    return (
      <View
        style={[
          styles.safe,
          { paddingTop: safeTop },
        ]}
      >
        <AppHeader showBack onBackPress={handleBack} title="Service Details" />
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={theme.colors.primary} />
          <AppText size="body" color="textMuted" style={styles.loadingText}>
            Loading service details...
          </AppText>
        </View>
      </View>
    );
  }

  // Error state
  if (!category) {
    return (
      <View
        style={[
          styles.safe,
          { paddingTop: safeTop },
        ]}
      >
        <AppHeader showBack onBackPress={handleBack} title="Service Details" />
        <View style={styles.errorContainer}>
          <Ionicons
            name="alert-circle"
            size={48}
            color={theme.colors.danger}
            style={styles.errorIcon}
          />
          <AppText weight="bold" size="h3" color="danger" style={styles.errorTitle}>
            {categoryRouteError ? 'Service temporarily unavailable' : 'Service Not Found'}
          </AppText>
          <AppText size="body" color="textMuted" style={styles.errorMessage}>
            {categoryRouteError || 'The service you’re looking for is no longer available.'}
          </AppText>
          {categoryRouteError && <AppButton title="Try again" onPress={loadService} />}
        </View>
      </View>
    );
  }

  const imageSource = category.servicecategoryImage
    ? { uri: category.servicecategoryImage }
    : require('../../assets/images/SampleService.png');

  const totalPrice = isCartCheckout ? filteredCartTotalPrice : effectiveSingleTotalPrice;
  const totalOriginalPrice = isCartCheckout
    ? filteredCartItems.reduce((sum, item) => {
        const itemOrig = (item.originalPrice != null && Number(item.originalPrice) > Number(item.price))
          ? Number(item.originalPrice)
          : Math.round((Number(item.price) * 1.35) / 10) * 10;
        return sum + (itemOrig * item.quantity);
      }, 0)
    : ((category.originalPrice != null && Number(category.originalPrice) > Number(category.price))
        ? Number(category.originalPrice) * quantity
        : Math.round((Number(category.price) * 1.35) / 10) * 10 * quantity);

  return (
    <View
      style={[
        styles.safe,
        { paddingTop: safeTop, paddingLeft: insets.left, paddingRight: insets.right },
      ]}
    >
      <AppHeader showBack onBackPress={handleBack} title={isCartCheckout ? "Checkout" : "Service Details"} />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {checkoutPanel}
        {isComingSoon(category?.status) && (
          <Animated.View
            entering={FadeInDown.duration(400)}
            style={{
              backgroundColor: '#FFF7ED',
              borderColor: '#FFEDD5',
              borderWidth: 1,
              borderRadius: 12,
              padding: 12,
              marginHorizontal: 16,
              marginBottom: 12,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <Ionicons name="time-outline" size={24} color="#EA580C" />
            <View style={{ flex: 1 }}>
              <AppText weight="bold" style={{ color: '#EA580C' }}>
                Coming Soon
              </AppText>
              <AppText size="small" style={{ color: '#C2410C', marginTop: 2 }}>
                This service is coming soon and is currently unavailable for booking.
              </AppText>
            </View>
          </Animated.View>
        )}

        {/* {!isRegionAllowed && !isComingSoon(category?.status) && (
          <Animated.View
            entering={FadeInDown.duration(400)}
            style={{
              backgroundColor: '#FFF7ED',
              borderColor: '#FFEDD5',
              borderWidth: 1,
              borderRadius: 12,
              padding: 12,
              marginHorizontal: 16,
              marginBottom: 12,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <Ionicons name="location-outline" size={24} color="#EA580C" />
            <View style={{ flex: 1 }}>
              <AppText weight="bold" style={{ color: '#EA580C' }}>
                We Will Be Coming Soon!
              </AppText>
              <AppText size="small" style={{ color: '#C2410C', marginTop: 2 }}>
                Services are not yet available in your selected region. You can view the service details below.
              </AppText>
            </View>
          </Animated.View>
        )} */}

        {isCartCheckout ? (
          /* Cart Order Summary Card (Screen 6) */
          <Animated.View entering={FadeInDown.duration(400)} style={styles.summaryCard}>
            <AppText weight="bold" size="body" style={styles.summaryTitle}>
              Order Summary
            </AppText>
            {filteredCartItems.map((item) => (
              <View key={item._id || item.serviceCategoryId} style={styles.summaryRow}>
                <AppText weight="medium" style={{ flex: 1, color: theme.colors.text }}>
                  {item.serviceCategoryName} {item.quantity > 1 ? `(x${item.quantity})` : ''}
                </AppText>
                <View style={{ alignItems: 'flex-end' }}>
                  <AppText weight="bold" style={{ color: theme.colors.text }}>
                    ₹{item.price * item.quantity}
                  </AppText>
                  {item.originalPrice != null && Number(item.originalPrice) > Number(item.price) && (
                    <AppText size="caption" color="textMuted" style={{ textDecorationLine: 'line-through' }}>
                      ₹{Number(item.originalPrice) * item.quantity}
                    </AppText>
                  )}
                </View>
              </View>
            ))}
          </Animated.View>
        ) : (
          /* Legacy Single Category Layout */
          <>
            {/* Hero Image */}
            <Animated.View entering={FadeInDown.duration(400)}>
              <Image source={imageSource} style={styles.heroImage} />
            </Animated.View>

            {/* Service Header Card */}
            <Animated.View entering={FadeInDown.delay(100).duration(400)}>
              <ServiceHeader
                name={category.serviceCategoryName}
                price={newUserPricing.isEligible ? newUserPricing.unitPrice : category.price}
                originalPrice={
                  newUserPricing.isEligible
                    ? Math.max(Number(category.originalPrice || 0), Number(category.price || 0))
                    : category.originalPrice
                }
                offerPrice={newUserPricing.isEligible ? newUserPricing.unitPrice : category.offerPrice}
                duration={category.durationInMinutes}
              />
            </Animated.View>

            {/* Special Offer Alert Banner */}
            {category && (
              (() => {
                const baseCurrentPrice = category.offerPrice != null ? Number(category.offerPrice) : Number(category.price || 0);
                const currentPrice = newUserPricing.isEligible ? newUserPricing.unitPrice : baseCurrentPrice;
                const rawOrig = Math.max(Number(category.originalPrice || 0), Number(category.price || 0));
                const origPrice = rawOrig > currentPrice
                  ? rawOrig
                  : Math.round((currentPrice * 1.35) / 10) * 10;
                const hasDiscount = origPrice > currentPrice;
                const discountPercent = hasDiscount ? Math.round(((origPrice - currentPrice) / origPrice) * 100) : 0;

                if (!hasDiscount) return null;

                return (
                  <Animated.View entering={FadeInDown.delay(150).duration(400)} style={styles.offerBannerCard}>
                    <View style={styles.offerBannerLeft}>
                      <Ionicons name="pricetag" size={20} color="#16A34A" />
                      <View style={{ marginLeft: 10, flex: 1 }}>
                        <AppText weight="bold" style={{ color: "#166534", fontSize: 13 }}>
                          Special Offer Available!
                        </AppText>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4, marginTop: 2 }}>
                          <AppText size="small" weight="bold" style={{ color: "#15803D" }}>
                            Offer: ₹{currentPrice}
                          </AppText>
                          <AppText size="small" style={{ color: "#166534", textDecorationLine: "line-through" }}>
                            Original: ₹{origPrice}
                          </AppText>
                        </View>
                      </View>
                    </View>
                    <View style={styles.offerBannerBadge}>
                      <AppText weight="bold" style={{ color: "#FFFFFF", fontSize: 11 }}>
                        {discountPercent}% OFF
                      </AppText>
                    </View>
                  </Animated.View>
                );
              })()
            )}

            {/* Service Description */}
            {category.description && (
              <Animated.View entering={FadeInDown.delay(200).duration(400)}>
                <ServiceDescription description={category.description} />
              </Animated.View>
            )}

            {/* Quantity Selector */}
            {isRegionAllowed && (
              <Animated.View entering={FadeInDown.delay(300).duration(400)}>
                <QuantitySelector
                  quantity={quantity}
                  onIncrease={handleQuantityIncrease}
                  onDecrease={handleQuantityDecrease}
                  label="How many services needed?"
                />
              </Animated.View>
            )}
          </>
        )}

        {/* Service Location, Booking Mode Selector & Slots - Only when region is allowed */}
        {isRegionAllowed && (
          <>
            {/* SERVICE LOCATION SELECTOR CARD */}
            <TouchableOpacity
          style={styles.locationCard}
          onPress={() => setShowAddressModal(true)}
          activeOpacity={0.88}
        >
          <View style={[styles.locationIconCircle, { backgroundColor: theme.colors.primary + '18' }]}>
            <Ionicons name="location-sharp" size={18} color={theme.dark ? theme.colors.primaryDark : theme.colors.primary} />
          </View>

          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
              <AppText weight="bold" style={{ fontSize: 14 }}>Service Location</AppText>
              {selectedAddress?.title ? (
                <View style={{ backgroundColor: theme.colors.primary + '20', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 }}>
                  <AppText weight="bold" style={{ color: theme.dark ? theme.colors.text : theme.colors.primary, fontSize: 10, textTransform: 'uppercase' }}>
                    {selectedAddress.title}
                  </AppText>
                </View>
              ) : null}
            </View>

            {locatingAddress ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                <ActivityIndicator size="small" color={theme.colors.primary} />
                <AppText size="small" style={{ color: theme.colors.primary }}>
                  Detecting current location...
                </AppText>
              </View>
            ) : selectedAddress ? (
              <View style={{ marginTop: 3 }}>
                {selectedAddress.flatNo || selectedAddress.apartmentName ? (
                  <>
                    <AppText size="small" weight="bold" numberOfLines={1} style={{ color: theme.colors.text }}>
                      {[selectedAddress.flatNo ? `Flat/House ${selectedAddress.flatNo}` : '', selectedAddress.apartmentName].filter(Boolean).join(', ')}
                    </AppText>
                    <AppText size="caption" color="textMuted" numberOfLines={1} style={{ marginTop: 1 }}>
                      {selectedAddress.landmark ? `Near ${selectedAddress.landmark}, ` : ''}{selectedAddress.area || selectedAddress.line1 || selectedAddress.address}
                    </AppText>
                  </>
                ) : (
                  <>
                    <AppText size="small" color="textMuted" numberOfLines={1}>
                      {selectedAddress.line1 || selectedAddress.address || "Current Location"}
                    </AppText>
                    <AppText size="caption" style={{ color: '#EA580C', fontWeight: '600', marginTop: 2 }}>
                      ⚠️ Tap to add Flat & Building number
                    </AppText>
                  </>
                )}
              </View>
            ) : (
              <AppText size="small" color="textMuted" numberOfLines={1} style={{ marginTop: 2 }}>
                Tap to select or add address
              </AppText>
            )}
          </View>

          <View style={styles.changeActionBtn}>
            <AppText weight="semibold" style={{ color: theme.dark ? theme.colors.text : theme.colors.primary, fontSize: 12 }}>
              Change
            </AppText>
            <Ionicons name="chevron-forward" size={14} color={theme.dark ? theme.colors.text : theme.colors.primary} />
          </View>
        </TouchableOpacity>


            <Animated.View entering={FadeInDown.delay(400).duration(400)}>
              <BookingModeSelector
            selectedMode={bookingMode}
            onModeChange={(mode: 'now' | 'schedule' | 'recurring') => {
              if (mode === 'recurring') {
                if (!routeReady || isV2) {
                  Alert.alert('Recurring booking unavailable', isV2 ? 'Choose Book Now or Schedule Later for Home Helper.' : 'Could not check booking options. Please try again.');
                  return;
                }
                const targetService: any = category || serviceData;
                const actualPrice = targetService?.offerPrice != null 
                  ? Number(targetService.offerPrice)
                  : (targetService?.price != null ? Number(targetService.price) : 499);
                
                const serviceToUse = {
                  id: targetService?._id || targetService?.id || serviceCategoryId || '1',
                  name: targetService?.serviceCategoryName || targetService?.name || 'Service',
                  icon: 'sparkles-outline',
                  description: targetService?.description || '',
                  pricePerVisit: actualPrice,
                };
                
                const store = useRecurringStore.getState();
                store.resetDraft();
                store.updateDraft({ service: serviceToUse });
                
                navigation.navigate('RecurringBooking', {
                  fromServiceBooking: true,
                  serviceCategoryId: serviceCategoryId || targetService?._id,
                  serviceData: {
                    ...targetService,
                    _id: serviceToUse.id,
                    serviceCategoryName: serviceToUse.name,
                    price: actualPrice,
                    offerPrice: actualPrice,
                    description: serviceToUse.description,
                  },
                  domainServiceId,
                  fromMain,
                });
              } else {
                setBookingMode(mode);
                setV2Day(undefined);
                setV2Selection(undefined);
                setSelectedDate(null);
                setSelectedTime(null);
              }
            }}
          />
        </Animated.View>

        {/* Schedule Selector - Conditional */}
        {(bookingMode === 'schedule' || bookingMode === 'now') && (
          <Animated.View entering={FadeInDown.duration(400)}>
            {!routeReady ? (
              <TouchableOpacity disabled={!routeError} onPress={() => {
                if (isCartCheckout) { setCartRouting(undefined); setRoutingRetry(value => value + 1); }
                else void loadService();
              }}>
                <AppText>{routeError || 'Checking booking options…'}</AppText>
              </TouchableOpacity>
            ) : <ScheduleSelector
              isInstant={bookingMode === 'now'}
              homeHelper={isV2 ? {
                date: availability.date, selectedStart, slots: availability.slots,
                state: availability.state, error: availability.error,
                canCheck: availability.canCheck, fallbackFromToday: availability.fallbackFromToday,
                tomorrow: availability.tomorrow,
                onSelectDate: day => { setV2Day(day); setV2Selection(undefined); },
                refresh: availability.refresh,
                select: start => setV2Selection({ key: availability.queryKey, start }),
              } : undefined}
              serviceCategoryId={serviceCategoryId || category?._id}
              domainServiceId={domainServiceId || (typeof category?.domainService === 'string' ? category.domainService : (category?.domainService as any)?._id?.toString() || '')}
              selectedDate={selectedDate}
              selectedTime={selectedTime}
              onDatePress={() => setShowCalendar(true)}
              onTimePress={() => setShowTimePicker(true)}
              onSelectSlot={(date: Date, time: Date, slotId: string, slotLabel: string) => {
                setSelectedDate(date);
                setSelectedTime(time);
                if (slotId) setSelectedSlotId(slotId);
                if (slotLabel) setSelectedSlotLabel(slotLabel);
              }}
            />}
          </Animated.View>
        )}

        {/* Payment Options Section */}
        <Animated.View entering={FadeInDown.delay(500).duration(400)} style={styles.paymentOptionsCard}>
          <AppText weight="bold" style={{ marginBottom: 8 }}>Payment Options</AppText>

          <TouchableOpacity
            style={[
              styles.paymentOptionRow,
              paymentType === 'FULL' && styles.paymentOptionActive,
            ]}
            onPress={() => setPaymentType('FULL')}
            activeOpacity={0.8}
          >
            <Ionicons
              name={paymentType === 'FULL' ? 'radio-button-on' : 'radio-button-off'}
              size={18}
              color={paymentType === 'FULL' ? (theme.dark ? theme.colors.primaryDark : theme.colors.primary) : theme.colors.textMuted}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <AppText weight="semibold" size="small">Pay Amount</AppText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 6 }}>
                <AppText size="small" color="textMuted" style={{ flexShrink: 1 }}>Pay <AppText size="small" weight="bold" style={styles.paymentAmount}>₹{totalPrice - discountAmount}</AppText> online now</AppText>
                {totalOriginalPrice > (totalPrice - discountAmount) && (
                  <AppText size="caption" color="textMuted" style={{ textDecorationLine: 'line-through' }}>
                    ₹{totalOriginalPrice}
                  </AppText>
                )}
              </View>
            </View>
          </TouchableOpacity>

          {/*
          <TouchableOpacity
            style={[
              styles.paymentOptionRow,
              paymentType === 'ADVANCE' && styles.paymentOptionActive,
            ]}
            onPress={() => setPaymentType('ADVANCE')}
            activeOpacity={0.8}
          >
            <Ionicons
              name={paymentType === 'ADVANCE' ? 'radio-button-on' : 'radio-button-off'}
              size={18}
              color={paymentType === 'ADVANCE' ? (theme.dark ? theme.colors.primaryDark : theme.colors.primary) : theme.colors.textMuted}
            />
            
            <View style={{ flex: 1, gap: 2 }}>
              <AppText weight="semibold" size="small">Pay 18% Advance Amount</AppText>
              <AppText size="small" color="textMuted">
                Pay <AppText size="small" weight="bold" style={styles.paymentAmount}>₹{Math.round((totalPrice - discountAmount) * 0.18)}</AppText> now, remaining <AppText size="small" weight="semibold" style={styles.paymentAmount}>₹{Math.round((totalPrice - discountAmount) * 0.82) + convenienceFee}</AppText> collected after completion
              </AppText>
            </View>
            
          </TouchableOpacity>  */}
        </Animated.View>
          </>
        )}
        



        {/* Spacer */}
        <View style={styles.spacer} />

        {/* Bottom Action Bar */}
        <View style={[styles.bottomBar, { paddingBottom: safeBottom }]}>
          {isRegionAllowed ? (
            <>
              {/* Coupon Input Section */}
              <View style={styles.couponSection}>
                <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                  <Ionicons name="pricetag-outline" size={20} color={theme.colors.primary} style={{ marginRight: 8 }} />
                  {appliedCoupon ? (
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <AppText weight="bold" style={{ color: theme.colors.success }}>{appliedCoupon.code} Applied</AppText>
                      <TouchableOpacity onPress={removeCoupon} style={{ padding: 4 }}>
                        <Ionicons name="close-circle" size={20} color={theme.colors.danger} />
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View style={styles.couponInputContainer}>
                      <TextInput
                        style={styles.couponInput}
                        placeholder="Enter Coupon Code"
                        placeholderTextColor={theme.colors.textMuted}
                        value={couponCode}
                        onChangeText={(text) => {
                          setCouponCode(text.toUpperCase());
                          setCouponError('');
                        }}
                        autoCapitalize="characters"
                      />
                      <TouchableOpacity
                        style={[styles.applyButton, !couponLoading && !couponCode.trim() && styles.applyButtonDisabled]}
                        onPress={applyCoupon}
                        disabled={couponLoading || !couponCode.trim()}
                      >
                        {couponLoading ? (
                          <ActivityIndicator size="small" color="#fff" />
                        ) : (
                          <AppText weight="bold" style={{ color: '#fff', fontSize: 12 }}>APPLY</AppText>
                        )}
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
                {couponError ? (
                  <AppText size="small" color="danger" style={{ marginTop: 4 }}>{couponError}</AppText>
                ) : null}
              </View>

              <View style={styles.priceDisplay}>
                <AppText size="body" weight="semibold" style={{ flexShrink: 1 }}>
                  {isV2 ? 'Estimated total' : paymentType === 'ADVANCE' ? 'Advance to Pay:' : 'Total:'}
                </AppText>
                <View style={{ alignItems: 'flex-end', flexShrink: 1 }}>
                  {discountAmount > 0 ? (
                    <AppText
                      size="small"
                      style={{ color: theme.colors.textMuted, textDecorationLine: 'line-through' }}
                    >
                      ₹{totalPrice}
                    </AppText>
                  ) : totalOriginalPrice > totalPrice ? (
                    <AppText
                      size="small"
                      style={{ color: theme.colors.textMuted, textDecorationLine: 'line-through' }}
                    >
                      ₹{totalOriginalPrice}
                    </AppText>
                  ) : null}
                  <AppText
                    weight="bold"
                    size="h1"
                    style={styles.totalAmount}
                  >
                    ₹{paymentType === 'ADVANCE' ? Math.round((totalPrice - discountAmount) * 0.18) : (totalPrice - discountAmount)}
                  </AppText>
                </View>
              </View>

              {(() => {
                let disabledReason: string | null = null;
                if (isComingSoon(category?.status)) {
                  disabledReason = 'This service is coming soon and cannot be booked yet.';
                } else if (!booking && !paying && !checkout.busy) {
                  if (!checkout.ready || Boolean(checkout.attempt)) {
                    disabledReason = 'Complete or cancel your active Home Helper checkout above before starting a new booking.';
                  } else if (!routeReady) {
                    disabledReason = routeError || 'Checking booking availability for this service...';
                  } else if (!selectedAddress) {
                    disabledReason = 'Service address is not selected. Please add or select an address above to book.';
                  } else if (!selectedAddress.flatNo || !selectedAddress.apartmentName) {
                    disabledReason = 'Address details incomplete. Please add House/Flat No. and Building Name above.';
                  } else if (isV2 && !selectedStart) {
                    if (availability.state === 'loading') {
                      disabledReason = 'Checking available time slots for your address...';
                    } else if (availability.state === 'error') {
                      disabledReason = availability.error || 'Could not load available time slots. Please retry.';
                    } else if (!availability.slots?.length) {
                      disabledReason = 'No time slots available for the selected date. Please try another date.';
                    } else {
                      disabledReason = 'Please select an available time slot above to continue.';
                    }
                  } else if (!isV2 && bookingMode === 'schedule' && (!selectedDate || !selectedTime)) {
                    if (!selectedDate && !selectedTime) {
                      disabledReason = 'Please select a date and time above to schedule your booking.';
                    } else if (!selectedDate) {
                      disabledReason = 'Please select a date above to schedule your booking.';
                    } else {
                      disabledReason = 'Please select a time above to schedule your booking.';
                    }
                  }
                }

                if (!disabledReason) return null;
                return (
                  <View style={styles.disabledReasonBanner}>
                    <Ionicons name="information-circle" size={18} color="#B45309" style={{ marginTop: 1 }} />
                    <AppText size="small" weight="medium" style={styles.disabledReasonText}>
                      {disabledReason}
                    </AppText>
                  </View>
                );
              })()}

              <AppButton
                title={
                  isComingSoon(category?.status)
                    ? 'Coming Soon - Booking Unavailable'
                    : (booking || paying)
                      ? 'Processing Payment...'
                      : bookingMode === 'schedule'
                        ? (paymentType === 'ADVANCE' ? 'Pay Advance & Schedule' : 'Pay & Schedule')
                        : (paymentType === 'ADVANCE' ? 'Pay Advance & Book' : 'Pay & Book')
                }
                disabled={isComingSoon(category?.status) || booking || paying || checkout.busy || !checkout.ready ||
                  Boolean(checkout.attempt) || !routeReady || (isV2 ? !selectedStart : bookingMode === 'schedule' && (!selectedDate || !selectedTime))}
                onPress={handleBookNow}
                loading={booking || paying}
                variant="primary"
                style={styles.bookButton}
                textStyle={styles.bookButtonText}
              />
            </>
          ) : (
            <View style={styles.unavailableContainer}>
              <Ionicons name="time-outline" size={20} color="#EA580C" style={{ marginRight: 6 }} />
              <AppText size="small" weight="semibold" style={{ color: '#EA580C' }}>
                Coming soon to your region • Booking unavailable
              </AppText>
            </View>
          )}
        </View>
      </ScrollView>

      {/* Modals */}
      <CalendarModal
        visible={showCalendar}
        selectedDate={isV2 ? v2CalendarDate : selectedDate}
        onClose={() => setShowCalendar(false)}
        onSelect={date => {
          if (isV2) {
            setV2Day(calendarKey(date));
            setV2Selection(undefined);
          } else setSelectedDate(date);
        }}
        minDate={calendarMin}
        maxDate={calendarMax}
      />

      {showTimePicker && (
        <DateTimePicker
          mode="time"
          value={selectedTime || new Date()}
          onChange={(e, time) => {
            setShowTimePicker(false);
            if (time) setSelectedTime(time);
          }}
        />
      )}

      {paymentModal}

      {/* PAYMENT SUMMARY BOTTOM SHEET MODAL */}
      <Modal
        visible={showPaymentSummarySheet}
        animationType="slide"
        transparent={true}
        onRequestClose={() => {
          if (!booking && !paying) setShowPaymentSummarySheet(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={styles.modalBackdrop}
            activeOpacity={1}
            onPress={() => {
              if (!booking && !paying) setShowPaymentSummarySheet(false);
            }}
          />

          <View style={[styles.modalSheet, { backgroundColor: theme.colors.surface, paddingBottom: Math.max(insets.bottom, 20) }]}>
            <View style={[styles.modalHeader, { borderBottomColor: theme.colors.border }]}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <AppText weight="bold" style={[styles.modalHeaderTitle, { color: theme.colors.text }]}>
                  Payment Summary
                </AppText>
                <AppText size="caption" color="textMuted" numberOfLines={1} style={{ marginTop: 2 }}>
                  {isCartCheckout ? `Cart Checkout (${filteredCartItems.length} ${filteredCartItems.length === 1 ? 'item' : 'items'})` : category?.serviceCategoryName}
                </AppText>
              </View>
              <TouchableOpacity
                style={[styles.modalCloseBtn, { backgroundColor: theme.colors.background }]}
                onPress={() => {
                  if (!booking && !paying) setShowPaymentSummarySheet(false);
                }}
                disabled={booking || paying}
              >
                <Ionicons name="close" size={20} color={theme.colors.textMuted} />
              </TouchableOpacity>
            </View>

            {(() => {
              const netServiceAmount = Math.max(0, totalPrice - discountAmount);
              const payableAmount = paymentType === 'ADVANCE'
                ? Math.round(netServiceAmount * 0.18) + convenienceFee
                : netServiceAmount + convenienceFee;
              const remainingAmount = paymentType === 'ADVANCE'
                ? Math.max(0, Math.round(netServiceAmount * 0.82))
                : 0;

              return (
                <>
                  <View style={[styles.paymentSummaryBox, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}>
                    <View style={styles.paymentSheetBillRow}>
                      <AppText size="body" color="textMuted">
                        {!isCartCheckout && quantity > 1 ? `Price Amount (×${quantity})` : 'Price Amount'}
                      </AppText>
                      <AppText size="body" weight="semibold" style={{ color: theme.colors.text }}>
                        ₹{totalPrice}
                      </AppText>
                    </View>

                    {discountAmount > 0 && (
                      <View style={styles.paymentSheetBillRow}>
                        <AppText size="body" style={{ color: '#16A34A' }}>
                          Discount{appliedCoupon?.code ? ` (${appliedCoupon.code})` : ''}
                        </AppText>
                        <AppText size="body" weight="semibold" style={{ color: '#16A34A' }}>
                          -₹{discountAmount}
                        </AppText>
                      </View>
                    )}

                    <View style={styles.paymentSheetBillRow}>
                      <AppText size="body" color="textMuted">
                        Convenience Fee
                      </AppText>
                      <AppText size="body" weight="semibold" style={{ color: theme.colors.text }}>
                        ₹{convenienceFee}
                      </AppText>
                    </View>

                    <View style={[styles.paymentSummaryDivider, { backgroundColor: theme.colors.border }]} />

                    <View style={styles.paymentSheetBillRow}>
                      <AppText size="body" weight="bold" style={{ color: theme.colors.text }}>
                        {paymentType === 'ADVANCE' ? 'Advance to Pay (18% + Fee)' : 'Total Payable'}
                      </AppText>
                      <AppText size="h2" weight="bold" style={{ color: theme.colors.primary }}>
                        ₹{payableAmount}
                      </AppText>
                    </View>

                    {paymentType === 'ADVANCE' && (
                      <View style={[styles.paymentSheetBillRow, { marginTop: 6 }]}>
                        <AppText size="small" color="textMuted">
                          Remaining Balance (after service)
                        </AppText>
                        <AppText size="small" weight="semibold" style={{ color: theme.colors.text }}>
                          ₹{remainingAmount}
                        </AppText>
                      </View>
                    )}
                  </View>

                  <View style={styles.paymentSecurityRow}>
                    <Ionicons name="shield-checkmark-outline" size={16} color={theme.colors.textMuted} />
                    <AppText size="caption" color="textMuted">
                      Proceed to secure Razorpay checkout
                    </AppText>
                  </View>

                  <AppButton
                    title={(booking || paying) ? 'Opening Checkout...' : `Proceed to Pay ₹${payableAmount}`}
                    onPress={handleConfirmAndPay}
                    loading={booking || paying}
                    disabled={booking || paying}
                    variant="primary"
                    style={styles.bookButton}
                    textStyle={styles.bookButtonText}
                  />
                </>
              );
            })()}
          </View>
        </View>
      </Modal>

      {/* ADDRESS SELECTION BOTTOM SHEET MODAL */}
      <Modal
        visible={showAddressModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowAddressModal(false)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={styles.modalBackdrop}
            activeOpacity={1}
            onPress={() => setShowAddressModal(false)}
          />

          <View style={[styles.modalSheet, { paddingBottom: Math.max(insets.bottom, 20) }]}>
            {/* Header */}
            <View style={styles.modalHeader}>
              <View>
                <AppText weight="bold" style={styles.modalHeaderTitle}>
                  Select Service Address
                </AppText>
                <AppText size="caption" color="textMuted" style={{ marginTop: 2 }}>
                  Where should our professional arrive?
                </AppText>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowAddressModal(false)}
              >
                <Ionicons name="close" size={20} color="#64748B" />
              </TouchableOpacity>
            </View>

            {/* Quick Actions */}
            <View style={styles.quickActionsRow}>
              <TouchableOpacity
                style={styles.quickActionBtn}
                onPress={() => {
                  setShowAddressModal(false);
                  handleUseCurrentLocation();
                }}
                activeOpacity={0.8}
              >
                <View style={[styles.quickActionIconBg, { backgroundColor: "#ECFDF5" }]}>
                  <Ionicons name="navigate" size={18} color="#059669" />
                </View>
                <AppText weight="semibold" style={styles.quickActionText}>
                  Use Current GPS
                </AppText>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.quickActionBtn}
                onPress={handleOpenAddAddress}
                activeOpacity={0.8}
              >
                <View style={[styles.quickActionIconBg, { backgroundColor: "#EFF6FF" }]}>
                  <Ionicons name="add" size={20} color="#2563EB" />
                </View>
                <AppText weight="semibold" style={styles.quickActionText}>
                  Add New Address
                </AppText>
              </TouchableOpacity>
            </View>

            {/* Saved Addresses List Header */}
            <AppText weight="bold" size="small" color="textMuted" style={styles.savedAddressesTitle}>
              Saved Addresses
            </AppText>

            {savedAddresses.length > 0 && (
              <AppSearchBar
                value={addressSearchQuery}
                onChangeText={setAddressSearchQuery}
                placeholder="Search saved addresses..."
                onClear={() => setAddressSearchQuery("")}
                containerStyle={{ marginBottom: 10, marginHorizontal: 0, paddingVertical: 8 }}
              />
            )}

            <ScrollView style={{ maxHeight: 320 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {savedAddresses.length === 0 ? (
                <View style={styles.emptyAddressBox}>
                  <Ionicons name="location-outline" size={36} color="#94A3B8" />
                  <AppText size="small" color="textMuted" style={{ marginTop: 8, textAlign: "center" }}>
                    No saved addresses found. You can add a new address or use current GPS location above.
                  </AppText>
                </View>
              ) : savedAddresses.filter((addr: any) => {
                  if (!addressSearchQuery.trim()) return true;
                  const q = addressSearchQuery.toLowerCase().trim();
                  const title = (addr.title || "").toLowerCase();
                  const line1 = (addr.line1 || addr.address || "").toLowerCase();
                  const area = (addr.area || "").toLowerCase();
                  const landmark = (addr.landmark || "").toLowerCase();
                  const apartment = (addr.apartmentName || "").toLowerCase();
                  const flatNo = (addr.flatNo || "").toLowerCase();
                  return (
                    title.includes(q) ||
                    line1.includes(q) ||
                    area.includes(q) ||
                    landmark.includes(q) ||
                    apartment.includes(q) ||
                    flatNo.includes(q)
                  );
                }).length === 0 ? (
                <View style={styles.emptyAddressBox}>
                  <Ionicons name="search-outline" size={32} color="#94A3B8" />
                  <AppText size="small" color="textMuted" style={{ marginTop: 8, textAlign: "center" }}>
                    No saved address matches &quot;{addressSearchQuery}&quot;.
                  </AppText>
                </View>
              ) : (
                savedAddresses
                  .filter((addr: any) => {
                    if (!addressSearchQuery.trim()) return true;
                    const q = addressSearchQuery.toLowerCase().trim();
                    const title = (addr.title || "").toLowerCase();
                    const line1 = (addr.line1 || addr.address || "").toLowerCase();
                    const area = (addr.area || "").toLowerCase();
                    const landmark = (addr.landmark || "").toLowerCase();
                    const apartment = (addr.apartmentName || "").toLowerCase();
                    const flatNo = (addr.flatNo || "").toLowerCase();
                    return (
                      title.includes(q) ||
                      line1.includes(q) ||
                      area.includes(q) ||
                      landmark.includes(q) ||
                      apartment.includes(q) ||
                      flatNo.includes(q)
                    );
                  })
                  .map((addr: any, idx: number) => {
                  const isSelected =
                    (selectedAddress?._id && (selectedAddress._id === addr._id || selectedAddress._id === addr.id)) ||
                    (selectedAddress?.id && (selectedAddress.id === addr.id || selectedAddress.id === addr._id)) ||
                    (selectedAddress?.line1 && selectedAddress.line1 === (addr.line1 || addr.address));

                  const titleTag = addr.title || (idx === 0 ? "Home" : "Address");

                  return (
                    <TouchableOpacity
                      key={addr._id || addr.id || idx}
                      style={[
                        styles.addressItemCard,
                        isSelected && styles.addressItemCardActive,
                      ]}
                      onPress={() => handleSelectSavedAddress(addr)}
                      activeOpacity={0.8}
                    >
                      <View style={{ marginRight: 12, marginTop: 2 }}>
                        <Ionicons
                          name={isSelected ? "radio-button-on" : "radio-button-off"}
                          size={20}
                          color={isSelected ? theme.colors.primary : "#94A3B8"}
                        />
                      </View>

                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <AppText weight="bold" style={{ fontSize: 14, color: isSelected ? theme.colors.primary : "#0F172A" }}>
                            {titleTag}
                          </AppText>
                          {addr.isDefault && (
                            <View style={styles.defaultChip}>
                              <AppText style={styles.defaultChipText}>Default</AppText>
                            </View>
                          )}
                        </View>

                        {addr.flatNo || addr.apartmentName ? (
                          <AppText size="small" weight="medium" style={{ color: "#334155", marginTop: 2 }} numberOfLines={1}>
                            {[addr.flatNo ? `Flat ${addr.flatNo}` : '', addr.apartmentName].filter(Boolean).join(', ')}
                          </AppText>
                        ) : null}

                        <AppText size="caption" color="textMuted" numberOfLines={2} style={{ marginTop: 2 }}>
                          {addr.landmark ? `Near ${addr.landmark}, ` : ''}{addr.area || addr.line1 || addr.address}
                        </AppText>
                      </View>

                      <TouchableOpacity
                        style={styles.addressEditBtn}
                        onPress={() => handleEditAddressItem(addr)}
                      >
                        <Ionicons name="pencil" size={16} color="#64748B" />
                      </TouchableOpacity>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const createStyles = (theme: any) =>
  StyleSheet.create({
    safe: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    scrollView: {
      flex: 1,
    },
    scrollContent: {
      flexGrow: 1,
    },
    loadingContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: theme.spacing.xl,
    },
    loadingText: {
      marginTop: theme.spacing.md,
    },
    errorContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: theme.spacing.xl,
    },
    errorIcon: {
      marginBottom: theme.spacing.lg,
      opacity: 0.7,
    },
    errorTitle: {
      marginBottom: theme.spacing.sm,
      textAlign: 'center',
    },
    errorMessage: {
      textAlign: 'center',
      fontSize: 14,
    },
    heroImage: {
      width: '100%',
      aspectRatio: 1.85,
      maxHeight: 240,
      backgroundColor: theme.colors.surface,
    },
    spacer: {
      height: 12,
    },
    bottomBar: {
      paddingHorizontal: 16,
      paddingTop: 12,
      backgroundColor: theme.colors.surface,
      borderTopWidth: 1,
      borderTopColor: theme.colors.border,
    },
    priceDisplay: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 10,
      gap: 8,
    },
    totalAmount: {
      color: theme.dark ? theme.colors.text : theme.colors.primary,
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
    },
    bookButton: {
      minHeight: 50,
      paddingHorizontal: 12,
      borderRadius: theme.radius.md,
    },
    disabledReasonBanner: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      backgroundColor: '#FEF3C7',
      borderWidth: 1,
      borderColor: '#FCD34D',
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginBottom: 10,
    },
    disabledReasonText: {
      color: '#92400E',
      flex: 1,
      lineHeight: 18,
    },
    bookButtonText: {
      color: '#FFFFFF',
      fontWeight: '700',
      textAlign: 'center',
    },
    locationCard: {
      flexDirection: "row",
      alignItems: "center",
      padding: 12,
      backgroundColor: theme.colors.surface,
      marginHorizontal: 16,
      marginBottom: 12,
      borderRadius: theme.radius.md,
      borderWidth: 1,
      borderColor: theme.colors.border,
      gap: 8,
    },
    locationIconCircle: {
      width: 32,
      height: 32,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
    },
    changeActionBtn: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: theme.colors.primary + "15",
      paddingVertical: 6,
      paddingHorizontal: 8,
      borderRadius: 8,
      gap: 2,
    },
    modalOverlay: {
      flex: 1,
      justifyContent: "flex-end",
    },
    modalBackdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0,0,0,0.5)",
    },
    modalSheet: {
      backgroundColor: "#FFFFFF",
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingTop: 20,
      paddingHorizontal: 18,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: -4 },
      shadowOpacity: 0.15,
      shadowRadius: 12,
      elevation: 10,
    },
    modalHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: "#F1F5F9",
    },
    modalHeaderTitle: {
      fontSize: 18,
      color: "#0F172A",
    },
    modalCloseBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: "#F1F5F9",
      alignItems: "center",
      justifyContent: "center",
    },
    quickActionsRow: {
      flexDirection: "row",
      gap: 10,
      marginTop: 14,
    },
    quickActionBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: "#F8FAFC",
      borderRadius: 12,
      padding: 10,
      borderWidth: 1,
      borderColor: "#E2E8F0",
      gap: 8,
    },
    quickActionIconBg: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
    },
    quickActionText: {
      fontSize: 12,
      color: "#1E293B",
      flex: 1,
    },
    savedAddressesTitle: {
      marginTop: 16,
      marginBottom: 10,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    emptyAddressBox: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 28,
      paddingHorizontal: 16,
    },
    addressItemCard: {
      flexDirection: "row",
      alignItems: "center",
      padding: 14,
      backgroundColor: "#F8FAFC",
      borderRadius: 14,
      borderWidth: 1.5,
      borderColor: "#E2E8F0",
      marginBottom: 10,
    },
    addressItemCardActive: {
      borderColor: theme.colors.primary || "#047857",
      backgroundColor: "#F0FDF4",
    },
    defaultChip: {
      backgroundColor: "#ECFDF5",
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: "#A7F3D0",
    },
    defaultChipText: {
      fontSize: 10,
      color: "#059669",
      fontWeight: "700",
    },
    addressEditBtn: {
      padding: 6,
      borderRadius: 8,
      marginLeft: 8,
    },

    referralCard: {
      padding: 16,
      backgroundColor: theme.colors.surface,
      marginHorizontal: 16,
      marginTop: 12,
      borderRadius: 12,
    },
    referralRow: {
      flexDirection: "row",
      alignItems: "center",
      marginTop: 12,
    },
    referralInput: {
      flex: 1,
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: theme.radius.md,
      padding: theme.spacing.md,
      backgroundColor: theme.colors.background,
    },
    couponSection: {
      backgroundColor: theme.colors.background,
      borderRadius: theme.radius.md,
      padding: 8,
      marginBottom: 10,
      borderWidth: 1,
      borderColor: theme.colors.border,
    },
    couponSectionApplied: {
      backgroundColor: "#FFFFFF",
      borderLeftWidth: 4,
      borderLeftColor: theme.colors.success,
    },
    couponInputContainer: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
    },
    couponInput: {
      flex: 1,
      minWidth: 0,
      minHeight: 44,
      paddingVertical: 6,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: theme.radius.sm,
      paddingHorizontal: 12,
      marginRight: 8,
      color: theme.colors.text,
      fontFamily: theme.fonts?.regular || 'System',
    },
    applyButton: {
      backgroundColor: theme.colors.primary,
      minWidth: 60,
      paddingHorizontal: 10,
      minHeight: 44,
      borderRadius: theme.radius.sm,
      justifyContent: 'center',
      alignItems: 'center',
    },
    applyButtonDisabled: {
      opacity: 0.55,
    },
    paymentOptionsCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radius.md,
      marginHorizontal: 16,
      padding: 12,
      borderWidth: 1,
      borderColor: theme.colors.border,
    },
    paymentOptionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 8,
      minHeight: 44,
      gap: 8,
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: 8,
      marginTop: 6,
    },
    paymentAmount: {
      fontVariant: ['tabular-nums'],
      color: theme.dark ? theme.colors.text : theme.colors.primary,
    },
    paymentOptionActive: {
      borderColor: theme.dark ? theme.colors.primaryDark : theme.colors.primary,
      backgroundColor: theme.colors.primary + '14',
    },
    paymentSheetOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.6)',
      justifyContent: 'flex-end',
    },
    paymentSheetContent: {
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      padding: 24,
    },
    paymentSheetHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 16,
    },
    paymentSheetPriceBox: {
      padding: 16,
      borderRadius: 12,
      alignItems: 'center',
      marginBottom: 16,
    },
    paymentMethodTabs: {
      flexDirection: 'row',
      marginBottom: 16,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.border,
    },
    paymentMethodTab: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 12,
      borderBottomWidth: 2,
      borderBottomColor: 'transparent',
    },
    paymentMethodTabActive: {
      borderBottomWidth: 2,
    },
    paymentInput: {
      height: 48,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 14,
      fontSize: 15,
      backgroundColor: theme.colors.background,
    },
    summaryCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: 12,
      marginHorizontal: 16,
      marginVertical: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: theme.colors.border,
    },
    summaryTitle: {
      marginBottom: 12,
    },
    summaryRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    billDetailsCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: 12,
      marginHorizontal: 16,
      marginTop: 12,
      padding: 16,
      borderWidth: 1,
      borderColor: theme.colors.border,
    },
    billRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginVertical: 4,
    },
    unavailableContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: `${theme.colors.danger || '#FF3B30'}15`,
      borderRadius: theme.radius.lg,
      paddingVertical: 12,
      paddingHorizontal: 16,
      width: '100%',
    },
    paymentSheetBillRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginVertical: 5,
      width: '100%',
    },
    paymentSummaryBox: {
      borderRadius: 14,
      borderWidth: 1,
      padding: 16,
      marginTop: 16,
      marginBottom: 12,
    },
    paymentSummaryDivider: {
      height: 1,
      width: '100%',
      marginVertical: 10,
    },
    paymentSecurityRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      marginBottom: 14,
    },
    cancelConfirmOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.55)',
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 24,
    },
    cancelConfirmBox: {
      width: '100%',
      borderRadius: 20,
      padding: 28,
      alignItems: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.18,
      shadowRadius: 16,
      elevation: 10,
    },
    cancelConfirmIconWrap: {
      marginBottom: 14,
    },
    cancelConfirmButtons: {
      flexDirection: 'row',
      gap: 12,
      width: '100%',
    },
    cancelConfirmBtn: {
      flex: 1,
      paddingVertical: 14,
      paddingHorizontal: 12,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cancelConfirmBtnOutline: {
      borderWidth: 1.5,
      backgroundColor: 'transparent',
    },
    cancelConfirmBtnFill: {
      borderWidth: 0,
    },
    offerBannerCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: '#ECFDF5',
      borderColor: '#BBF7D0',
      borderWidth: 1,
      borderRadius: theme.radius.md,
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginHorizontal: 16,
      marginBottom: 12,
      gap: 8,
    },
    offerBannerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
    },
    offerBannerBadge: {
      backgroundColor: '#26413C',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
    },
  });

export default ServiceBookingScreen;




/*
1.ServiceHeader.tsx - Beautiful service header with:

Floating card design with negative margin
Price badge with gradient
Duration badge
Professional shadows and styling
2.QuantitySelector.tsx - Smart quantity control with:

Animated count display with spring animation
Min/Max validation with disabled states
Responsive button sizing
Max quantity warning
3.BookingModeSelector.tsx - Mode selection with:

Two booking modes: "Book Now" & "Schedule Later"
Gradient active state
Icon support
Beautiful descriptions
4.ScheduleSelector.tsx - Date & time picker UI with:

Date and time selectors in one row
Smart date formatting ("Today", "Mar 15")
Visual confirmation box
Primary color indicators

5.ServiceDescription.tsx - Description display with:

HTML parsing and cleanup
Bullet point features with checkmarks
Beautiful feature cards
*/
