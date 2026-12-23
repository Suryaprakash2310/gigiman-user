import { ServiceAPI } from '@/src/api/service.api';
import CategoryCard from '@/src/components/service/CategoryCard';
import CategoryCardSkeleton from '@/src/components/service/CategoryCardSkeleton';
import AppHeader from '@/src/components/ui/AppHeader';
import AppText from '@/src/components/ui/AppText';
import { useAuthContext } from '@/src/context/AuthContext';
import { useBooking } from '@/src/context/BookingContext';
import { useCartContext } from '@/src/context/CartContext';
import { useTheme } from '@/src/theme/useTheme';
import {
  countUserBookings,
  extractNewUserOfferConfig,
  NewUserOfferConfig,
  resolveNewUserPricing,
} from '@/src/utils/newUserPricing';
import { isComingSoon, sortServicesByAvailability } from '@/src/utils/serviceStatus';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Platform,
  RefreshControl,
  StatusBar,
  StyleSheet,
  TouchableOpacity,
  View
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface CategoryItem {
  _id: string;
  serviceCategoryName: string;
  servicecategoryImage?: string;
  description?: string;
  price?: number;
  originalPrice?: number;
  offerPrice?: number;
  durationInMinutes?: number;
  employeeCount?: number;
  status?: string;
  newUserOffer?: NewUserOfferConfig;
  newUserPricing?: NewUserOfferConfig;
  newUserBookingLimit?: number;
  newUserPrice?: number;
  newUserDiscountPercent?: number;
  newUserDiscountAmount?: number;
}

interface CategoryState {
  items: CategoryItem[];
  loading: boolean;
  error: string | null;
  refreshing: boolean;
}

export default function ServiceCategory({ route, navigation }: any) {
  const { serviceName, domainId } = route.params;
  const { theme } = useTheme();
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const safeTop = insets.top > 0 ? insets.top : (Platform.OS === 'android' ? (StatusBar.currentHeight || 28) : 20);

  const { user } = useAuthContext();
  const { bookings } = useBooking();
  const { cartItems, addToCart, fetchCart } = useCartContext();

  const [responseOfferConfig, setResponseOfferConfig] = useState<NewUserOfferConfig | null>(null);
  const [backendUserBookingCount, setBackendUserBookingCount] = useState<number | null>(null);

  const userBookingCount = useMemo(
    () =>
      countUserBookings(
        bookings,
        backendUserBookingCount ?? (user as any)?.bookingCount ?? (user as any)?.totalBookings
      ),
    [bookings, backendUserBookingCount, user]
  );

  const [state, setState] = useState<CategoryState>({
    items: [],
    loading: true,
    error: null,
    refreshing: false,
  });

  useEffect(() => {
    loadCategories();
  }, [serviceName, domainId]);

  const hydrateItemOfferConfigs = useCallback(
    async (items: CategoryItem[], topLevelOffer: NewUserOfferConfig | null) => {
      const missingIds = items
        .filter((item) => !extractNewUserOfferConfig(item, topLevelOffer))
        .map((item) => item._id);

      if (missingIds.length === 0) return;

      const results = await Promise.allSettled(
        missingIds.map((id) => ServiceAPI.getServiceCategoryByIdAPI(id))
      );

      const offerById = new Map<string, NewUserOfferConfig>();
      let resolvedCount: number | null = null;

      results.forEach((result, idx) => {
        if (result.status !== 'fulfilled' || !result.value) return;
        const detail = result.value;
        if (typeof detail.userBookingCount === 'number') {
          resolvedCount = detail.userBookingCount;
        }
        const cfg = extractNewUserOfferConfig(
          detail.serviceCategory,
          extractNewUserOfferConfig(detail)
        );
        if (cfg) {
          offerById.set(missingIds[idx], cfg);
        }
      });

      if (resolvedCount !== null) {
        setBackendUserBookingCount(resolvedCount);
      }

      if (offerById.size > 0) {
        setState((prev) => ({
          ...prev,
          items: prev.items.map((item) => {
            const cfg = offerById.get(item._id);
            return cfg ? { ...item, newUserOffer: cfg } : item;
          }),
        }));
      }
    },
    []
  );

  const loadCategories = useCallback(async () => {
    try {
      setState((prev) => ({ ...prev, loading: true, error: null }));

      if (domainId) {
        const res = await ServiceAPI.getSubServicesByDomainId(domainId);
        const services = res?.services || [];
        const svc = services.find((s: any) => s.serviceName === serviceName);
        const cats = (svc?.serviceCategory || []) as CategoryItem[];
        const sortedCats = sortServicesByAvailability(cats);
        const topLevelOffer = extractNewUserOfferConfig(svc, extractNewUserOfferConfig(res));
        setResponseOfferConfig(topLevelOffer);
        if (typeof res?.userBookingCount === 'number') {
          setBackendUserBookingCount(res.userBookingCount);
        }
        setState((prev) => ({
          ...prev,
          items: sortedCats,
          loading: false,
        }));
        void hydrateItemOfferConfigs(sortedCats, topLevelOffer);
        return;
      }

      const res = await ServiceAPI.getSubServicesAPI();
      const filtered = (res.categoriesservices || []).filter(
        (c: any) => c.parentServiceName === serviceName
      ) as CategoryItem[];
      const sortedFiltered = sortServicesByAvailability(filtered);
      const topLevelOffer = extractNewUserOfferConfig(res);
      setResponseOfferConfig(topLevelOffer);
      if (typeof res?.userBookingCount === 'number') {
        setBackendUserBookingCount(res.userBookingCount);
      }

      setState((prev) => ({
        ...prev,
        items: sortedFiltered,
        loading: false,
      }));
      void hydrateItemOfferConfigs(sortedFiltered, topLevelOffer);
    } catch (err) {
      console.error('Error loading categories:', err);
      setState((prev) => ({
        ...prev,
        loading: false,
        error: 'Failed to load categories. Please try again.',
      }));
    }
  }, [serviceName, domainId, hydrateItemOfferConfigs]);

  const handleRefresh = useCallback(async () => {
    setState((prev) => ({ ...prev, refreshing: true }));
    await Promise.all([
      loadCategories(),
      fetchCart()
    ]);
    setState((prev) => ({ ...prev, refreshing: false }));
  }, [loadCategories, fetchCart]);

  const handleCategoryPress = useCallback(
    (item: CategoryItem) => {
      if (isComingSoon(item.status)) {
        Alert.alert('Coming Soon', 'This service is coming soon and cannot be booked yet.');
        return;
      }
      const itemOfferConfig = extractNewUserOfferConfig(item, responseOfferConfig);
      navigation.navigate('Booking', {
        serviceCategoryId: item._id,
        serviceData: itemOfferConfig
          ? { ...item, newUserOffer: itemOfferConfig }
          : item,
      });
    },
    [navigation, responseOfferConfig]
  );

  const handleAddToCart = useCallback(
    (item: CategoryItem) => {
      if (isComingSoon(item.status)) {
        Alert.alert('Coming Soon', 'This service is coming soon and cannot be booked yet.');
        return;
      }
      addToCart(item._id);
    },
    [addToCart]
  );

  const renderHeader = () => (
    <View style={styles.headerSection}>
      <AppText
        weight="bold"
        size="h2"
        style={[styles.headerTitle, { color: theme.colors.text }]}
      >
        Select a Service
      </AppText>
      <AppText size="small" color="textMuted" style={styles.headerSubtitle}>
        {state.items.length > 0
          ? `${state.items.length} option${state.items.length !== 1 ? 's' : ''
          } available`
          : 'Loading options...'}
      </AppText>
    </View>
  );

  const renderEmptyOrError = () => {
    if (state.loading) {
      return <CategoryCardSkeleton count={5} />;
    }

    if (state.error) {
      return (
        <View style={styles.centerContainer}>
          <Ionicons
            name="alert-circle"
            size={48}
            color={theme.colors.danger}
            style={{ marginBottom: 12 }}
          />
          <AppText weight="bold" size="body" color="danger">
            Oops! Something went wrong
          </AppText>
          <AppText size="small" color="textMuted" style={{ marginTop: 6 }}>
            {state.error}
          </AppText>
        </View>
      );
    }

    if (state.items.length === 0) {
      return (
        <View style={styles.centerContainer}>
          <Ionicons
            name="layers-outline"
            size={48}
            color={theme.colors.textMuted}
            style={{ marginBottom: 12 }}
          />
          <AppText weight="semibold" size="body" color="textMuted">
            No services available
          </AppText>
          <AppText size="small" color="textMuted" style={{ marginTop: 6 }}>
            Check back soon for more services
          </AppText>
        </View>
      );
    }

    return null;
  };

  return (
    <View
      style={[
        styles.safe,
        { paddingTop: safeTop },
      ]}
    >
      <AppHeader
        showBack
        onBackPress={() => {
          if (navigation.canGoBack()) {
            navigation.goBack();
          } else {
            navigation.navigate('MainServiceScreen');
          }
        }}
        title={serviceName}
      />
      <View style={{ flex: 1 }}>
        <FlatList
          style={{ flex: 1 }}
          data={state.items}
          keyExtractor={(item) => item._id}
          renderItem={({ item, index }) => {
            const basePrice = item.offerPrice != null ? Number(item.offerPrice) : Number(item.price || 0);
            const itemOfferConfig = extractNewUserOfferConfig(item, responseOfferConfig);
            const itemNewUserPricing = resolveNewUserPricing(
              basePrice,
              1,
              userBookingCount,
              itemOfferConfig
            );
            const isNewUserEligible = itemNewUserPricing.isEligible;
            const displayPrice = isNewUserEligible ? itemNewUserPricing.unitPrice : item.price;
            const displayOfferPrice = isNewUserEligible ? itemNewUserPricing.unitPrice : item.offerPrice;
            const displayOriginalPrice = isNewUserEligible
              ? Math.max(Number(item.originalPrice || 0), Number(item.price || 0))
              : item.originalPrice;

            return (
              <CategoryCard
                id={item._id}
                image={item.servicecategoryImage || (item as any).categoryImage || (item as any).serviceImage || (item as any).image}
                title={item.serviceCategoryName}
                description={item.description}
                price={displayPrice}
                originalPrice={displayOriginalPrice}
                offerPrice={displayOfferPrice}
                isNewUserCost={isNewUserEligible}
                duration={item.durationInMinutes}
                employeeCount={item.employeeCount}
                status={item.status}
                onPress={() => handleCategoryPress(item)}
                onAddToCart={() => handleAddToCart(item)}
                isAdded={cartItems.some((cart) => cart.serviceCategoryId === item._id)}
                index={index}
              />
            );
          }}
          ListHeaderComponent={renderHeader}
          ListEmptyComponent={renderEmptyOrError}
          refreshControl={
            <RefreshControl
              refreshing={state.refreshing}
              onRefresh={handleRefresh}
              tintColor={theme.colors.primary}
              colors={[theme.colors.primary]}
            />
          }
          contentContainerStyle={{
            paddingBottom: cartItems.length > 0 ? theme.spacing.xl + 70 : theme.spacing.xl,
          }}
          showsVerticalScrollIndicator={true}
        />
      </View>

      {/* Floating Bottom Cart Bar */}
      {cartItems.length > 0 && (
        <View style={[styles.floatingCartBar, { bottom: insets.bottom + 12 }]}>
          <AppText weight="semibold" style={styles.cartBarText}>
            Added to Cart ✓
          </AppText>
          <TouchableOpacity
            style={styles.viewCartBtn}
            onPress={() => navigation.navigate('CartScreen')}
          >
            <AppText weight="bold" color="primary" style={styles.viewCartText}>
              View Cart ({cartItems.length})
            </AppText>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const createStyles = (theme: any) =>
  StyleSheet.create({
    safe: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    headerSection: {
      paddingHorizontal: theme.spacing.lg,
      paddingTop: theme.spacing.lg,
      paddingBottom: theme.spacing.md,
    },
    headerTitle: {
      marginBottom: theme.spacing.xs,
    },
    headerSubtitle: {
      fontSize: 13,
    },
    centerContainer: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: theme.spacing.xl,
      paddingVertical: theme.spacing.xl,
      flex: 1,
    },
    floatingCartBar: {
      position: 'absolute',
      left: 16,
      right: 16,
      backgroundColor: '#2E3E5C', // Charcoal slate
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.15,
      shadowRadius: 8,
      elevation: 6,
    },
    cartBarText: {
      color: '#FFFFFF',
      fontSize: 14,
    },
    viewCartBtn: {
      backgroundColor: '#FFFFFF',
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    viewCartText: {
      fontSize: 12,
    },
  });