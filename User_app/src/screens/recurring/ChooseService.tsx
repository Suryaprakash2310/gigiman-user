// src/screens/recurring/ChooseService.tsx
import React, { useState, useEffect } from 'react';
import { StyleSheet, View, ScrollView, StatusBar, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import AppText from '../../components/ui/AppText';
import { useRecurringStore, MOCK_SERVICES } from '../../store/recurringStore';
import ServiceCard from '../../components/recurring/ServiceCard';
import PrimaryButton from '../../components/recurring/PrimaryButton';
import SectionHeader from '../../components/recurring/SectionHeader';
import { RecurringService } from '../../types/recurring';
import { ServiceAPI } from '../../api/service.api';

export default function ChooseService() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const editPlanId = route.params?.editPlanId;

  const { draft, updateDraft, plans } = useRecurringStore();
  const [selectedService, setSelectedService] = useState<RecurringService | null>(null);
  const [servicesList, setServicesList] = useState<RecurringService[]>(MOCK_SERVICES);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    async function loadServices() {
      try {
        const res = await ServiceAPI.getSubServicesAPI();
        if (res?.categoriesservices && res.categoriesservices.length > 0) {
          const mapped: RecurringService[] = res.categoriesservices.map((cat: any) => ({
            id: cat._id,
            name: cat.serviceCategoryName || cat.parentServiceName || 'Cleaning Service',
            icon: 'sparkles-outline',
            description: cat.description || `Professional ${cat.serviceCategoryName || 'service'}`,
            pricePerVisit: cat.offerPrice != null ? Number(cat.offerPrice) : (cat.price != null ? Number(cat.price) : 499),
          }));
          setServicesList(mapped);
          if (!selectedService && !editPlanId && !draft.service) {
            setSelectedService(mapped[0]);
          }
        }
      } catch (err) {
        console.warn('Failed to load subservices from API, using default services:', err);
      } finally {
        setLoading(false);
      }
    }
    loadServices();
  }, []);

  useEffect(() => {
    if (editPlanId) {
      const planToEdit = plans.find(p => p.id === editPlanId);
      if (planToEdit) {
        setSelectedService(planToEdit.service);
        updateDraft(planToEdit);
      }
    } else if (draft.service) {
      setSelectedService(draft.service);
    }
  }, [editPlanId, draft.service]);

  const handleContinue = async () => {
    if (!selectedService) return;
    if (/^[a-f\d]{24}$/i.test(selectedService.id)) {
      try {
        const route = await ServiceAPI.getServiceCategoryByIdAPI(selectedService.id);
        if (route?.bookingFlow !== 'legacy') {
          Alert.alert('Recurring booking unavailable', 'Choose Book Now or Schedule Later for Home Helper.');
          return;
        }
      } catch (error) {
        if ((error as { response?: { status?: number } })?.response?.status !== 404) {
          Alert.alert('Recurring booking unavailable', 'Could not check booking options. Please try again.');
          return;
        }
      }
    }
    updateDraft({ service: selectedService });
    navigation.navigate('RecurringBooking', { editPlanId, serviceData: selectedService });
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor="#F8F9FA" />
      
      {/* Premium Header */}
      <View style={styles.header}>
        <TouchableOpacity 
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
        >
          <Ionicons name="arrow-back" size={24} color="#111827" />
        </TouchableOpacity>
        
        <View style={styles.headerTextContainer}>
          <AppText weight="bold" style={styles.headerTitle}>
            {editPlanId ? 'Edit Plan' : 'New Recurring Plan'}
          </AppText>
          <AppText style={styles.headerSubtitle}>
            Step 1 of 2 • Select Service
          </AppText>
        </View>
      </View>

      <ScrollView 
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        <View style={styles.container}>
          <SectionHeader 
            title="Choose Service"
            subtitle="Select the type of professional cleaning you want to schedule recurrently."
          />

          <View style={styles.grid}>
            {loading ? (
              <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                <ActivityIndicator size="large" color="#0F6A4B" />
                <AppText style={{ marginTop: 12, color: '#6B7280' }}>Loading available services...</AppText>
              </View>
            ) : (
              servicesList.map((service) => (
                <ServiceCard
                  key={service.id}
                  name={service.name}
                  description={service.description}
                  icon={service.icon as any}
                  pricePerVisit={service.pricePerVisit}
                  selected={selectedService?.id === service.id}
                  onPress={() => setSelectedService(service)}
                  style={styles.serviceCard}
                />
              ))
            )}
          </View>
        </View>
      </ScrollView>

      {/* Sticky Bottom Actions */}
      <View style={styles.bottomBar}>
        <PrimaryButton
          title="Continue"
          onPress={handleContinue}
          disabled={!selectedService}
          iconName="arrow-forward"
          style={styles.continueBtn}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    backgroundColor: '#FFFFFF',
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F3F4F6',
    marginRight: 12,
  },
  headerTextContainer: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 20,
    color: '#111827',
  },
  headerSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 24,
  },
  container: {
    padding: 20,
  },
  grid: {
    gap: 12,
    marginTop: 8,
  },
  serviceCard: {
    marginBottom: 4,
  },
  bottomBar: {
    padding: 20,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
  },
  continueBtn: {
    shadowColor: '#0F6A4B',
    shadowOpacity: 0.15,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 10,
  },
});
