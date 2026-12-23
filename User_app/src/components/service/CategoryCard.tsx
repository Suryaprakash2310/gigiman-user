import AppText from '@/src/components/ui/AppText';
import OptimizedImage from '@/src/components/ui/OptimizedImage';
import { useTheme } from '@/src/theme/useTheme';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Image,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { getStatusBadgeConfig, isComingSoon } from '@/src/utils/serviceStatus';

const { width } = Dimensions.get('window');

interface CategoryCardProps {
  id: string;
  image?: string | null;
  title: string;
  description?: string;
  price?: string | number;
  originalPrice?: string | number;
  offerPrice?: string | number;
  duration?: number;
  employeeCount?: number;
  status?: string;
  onPress?: () => void;
  index?: number;
  onAddToCart?: () => void;
  isAdded?: boolean;
  isNewUserCost?: boolean;
}

const CategoryCard: React.FC<CategoryCardProps> = ({
  id,
  title,
  description,
  price,
  originalPrice,
  offerPrice,
  duration = 60,
  employeeCount,
  image,
  status,
  onPress,
  index = 0,
  onAddToCart,
  isAdded = false,
  isNewUserCost = false,
}) => {
  const { theme } = useTheme();
  const styles = createStyles(theme);

  const [imageLoading, setImageLoading] = useState(true);
  const [imageError, setImageError] = useState(false);

  const badgeConfig = getStatusBadgeConfig(status);
  const comingSoon = isComingSoon(status);

  const currentPrice = offerPrice != null ? Number(offerPrice) : (price != null ? Number(price) : null);
  const origPrice = (originalPrice != null && Number(originalPrice) > Number(currentPrice))
    ? Number(originalPrice)
    : (currentPrice != null && currentPrice > 0 ? Math.round((currentPrice * 1.35) / 10) * 10 : null);
  const hasDiscount = origPrice != null && currentPrice != null && origPrice > currentPrice;
  const discountPercent = hasDiscount ? Math.round(((origPrice - currentPrice) / origPrice) * 100) : 0;

  const handleCardPress = () => {
    if (comingSoon) {
      Alert.alert('Coming Soon', 'This service is coming soon and cannot be booked yet.');
      return;
    }
    if (onPress) {
      onPress();
    }
  };

  return (
    <Animated.View
      entering={FadeInDown.delay(index * 60).duration(350)}
    >
      <Pressable
        onPress={handleCardPress}
        android_ripple={{ color: `${theme.colors.primary}15` }}
        style={({ pressed }) => [
          styles.card,
          pressed && { opacity: 0.9 },
        ]}
      >
        {/* Image Section */}
        <View style={styles.imageWrapper}>
          <OptimizedImage
            uri={image}
            style={styles.image}
            contentFit="cover"
            transition={250}
          />
        </View>

        {/* Content Section */}
        <View style={styles.contentWrapper}>
          <View>
            <View style={styles.headerRow}>
              <AppText
                weight="bold"
                size="body"
                numberOfLines={2}
                style={[styles.title, { flex: 1 }]}
              >
                {title}
              </AppText>
              {badgeConfig && (
                <View
                  style={[
                    styles.badge,
                    {
                      backgroundColor: badgeConfig.bgColor,
                      borderColor: badgeConfig.borderColor,
                    },
                  ]}
                >
                  <AppText
                    weight="bold"
                    style={[styles.badgeText, { color: badgeConfig.textColor }]}
                  >
                    {badgeConfig.label}
                  </AppText>
                </View>
              )}
            </View>
          </View>

          <View style={styles.detailsRow}>
            {/* Duration */}
            <View style={styles.detailItem}>
              <Ionicons
                name="time-outline"
                size={14}
                color={theme.colors.primary}
              />
              <AppText size="caption" weight="medium">
                {duration}m
              </AppText>
            </View>

            {/* Employee Count */}
            {employeeCount ? (
              <View style={styles.detailItem}>
                <Ionicons
                  name="person-outline"
                  size={14}
                  color={theme.colors.primary}
                />
                <AppText size="caption" weight="medium">
                  {employeeCount} employee
                </AppText>
              </View>
            ) : null}
          </View>

          {/* Action / Price Row */}
          <View style={styles.actionRow}>
            {currentPrice != null ? (
              <View style={styles.priceColumn}>
                <View style={styles.priceNumberRow}>
                  <AppText size="body" weight="bold" color="primary">
                    ₹{currentPrice}
                  </AppText>
                  {hasDiscount && (
                    <AppText size="caption" color="textMuted" style={styles.originalPriceText}>
                      ₹{origPrice}
                    </AppText>
                  )}
                </View>
                {(hasDiscount || isNewUserCost) && (
                  <View style={styles.badgeRow}>
                    {hasDiscount && (
                      <View style={styles.discountBadge}>
                        <AppText size="caption" weight="bold" style={styles.discountBadgeText}>
                          {discountPercent}% OFF
                        </AppText>
                      </View>
                    )}
                    {isNewUserCost && (
                      <View style={styles.newUserBadge}>
                        <AppText size="caption" weight="bold" style={styles.newUserBadgeText}>
                          New User Cost
                        </AppText>
                      </View>
                    )}
                  </View>
                )}
              </View>
            ) : <View style={{ flex: 1 }} />}

            {comingSoon ? (
              <View style={styles.comingSoonBtn}>
                <AppText
                  weight="bold"
                  size="caption"
                  style={{ color: '#EA580C' }}
                >
                  Coming Soon
                </AppText>
              </View>
            ) : onAddToCart ? (
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  onAddToCart();
                }}
                style={[
                  styles.addToCartBtn,
                  isAdded && styles.addedBtn
                ]}
              >
                <AppText
                  weight="bold"
                  size="caption"
                  style={{ color: isAdded ? theme.colors.success : '#fff' }}
                >
                  {isAdded ? '✓ Added' : 'Add to Cart'}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Arrow (Legacy) */}
        {!onAddToCart && !comingSoon && (
          <Ionicons
            name="chevron-forward"
            size={18}
            color={theme.colors.primary}
            style={styles.arrow}
          />
        )}
      </Pressable>
    </Animated.View>
  );
};

const createStyles = (theme: any) =>
  StyleSheet.create({
    headerRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 6,
      marginBottom: 3,
    },
    badge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 6,
      borderWidth: 1,
      alignSelf: 'flex-start',
    },
    badgeText: {
      fontSize: 10,
      textTransform: 'uppercase',
      letterSpacing: 0.3,
    },
    comingSoonBtn: {
      backgroundColor: '#FFF7ED',
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderWidth: 1,
      borderColor: '#FFEDD5',
      flexShrink: 0,
    },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: theme.colors.surface,
      borderRadius: 14,
      marginHorizontal: 16,
      marginVertical: 6,
      paddingVertical: 10,
      paddingRight: 12,
      overflow: 'hidden',
      borderWidth: theme.dark ? 1 : 0,
      borderColor: theme.colors.border,
      shadowColor: theme.colors.cardShadow,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.08,
      shadowRadius: 6,
      elevation: 2,
    },

    imageWrapper: {
      width: 90,
      height: 90,
      borderRadius: 12,
      marginLeft: 12,
      overflow: 'hidden',
      backgroundColor: theme.colors.background,
    },

    image: {
      width: '100%',
      height: '100%',
    },

    loader: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: `${theme.colors.background}80`,
    },

    gradientPlaceholder: {
      width: '100%',
      height: '100%',
      justifyContent: 'center',
      alignItems: 'center',
    },

    contentWrapper: {
      flex: 1,
      paddingHorizontal: 10,
      paddingVertical: 6,
      justifyContent: 'space-between',
    },

    title: {
      marginBottom: 3,
      
    },

    description: {
      fontSize: 12,
      lineHeight: 15,
    },

    detailsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginTop: 4,
    },

    detailItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },

    actionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 8,
      gap: 8,
    },

    priceColumn: {
      flex: 1,
      flexShrink: 1,
      marginRight: 4,
    },

    badgeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 5,
      marginTop: 4,
    },

    priceNumberRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 4,
    },

    originalPriceText: {
      textDecorationLine: 'line-through',
      fontSize: 11,
      opacity: 0.7,
    },

    discountBadge: {
      backgroundColor: '#DCFCE7',
      borderRadius: 4,
      paddingHorizontal: 4,
      paddingVertical: 1,
      borderWidth: 0.5,
      borderColor: '#86EFAC',
    },

    discountBadgeText: {
      color: '#16A34A',
      fontSize: 9,
    },

    newUserBadge: {
      backgroundColor: '#EFF6FF',
      borderRadius: 4,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderWidth: 0.5,
      borderColor: '#BFDBFE',
    },

    newUserBadgeText: {
      color: '#1D4ED8',
      fontSize: 9,
    },

    addToCartBtn: {
      backgroundColor: theme.colors.primary,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 7,
      flexShrink: 0,
    },

    addedBtn: {
      backgroundColor: `${theme.colors.success}15`,
      borderWidth: 1,
      borderColor: theme.colors.success,
    },

    arrow: {
      marginRight: 8,
    },
  });

export default CategoryCard;