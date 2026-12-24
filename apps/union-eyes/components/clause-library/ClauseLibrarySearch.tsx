"use client";

/**
 * Phase 5B: Clause Library Search Component
 * Advanced search interface with filters for shared clauses
 */

import { useTranslations } from 'next-intl';
import { useCodeLabel } from '@/lib/client/code-labels';
import { useState, useEffect } from "react";
import { useDebounce } from "@/lib/hooks/use-debounce";
import { Search, Filter, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { CLAUSE_TYPES } from "@/components/clause-library/clause-types";

interface SearchFilters {
  query: string;
  clauseTypes: string[];
  sectors: string[];
  provinces: string[];
  sharingLevels: string[];
  includeExpired: boolean;
}

interface ClauseLibrarySearchProps {
  onSearch: (filters: SearchFilters) => void;
  isLoading?: boolean;
  initialQuery?: string;
}

export function ClauseLibrarySearch({ onSearch, isLoading, initialQuery = "" }: ClauseLibrarySearchProps) {
  const tx = useTranslations('screens.clauseLibrarySearch');
  const code = useCodeLabel();
  const sectorOptions = [
    { value: "public", label: tx('publicSector') },
    { value: "private", label: tx('privateSector') },
    { value: "education", label: tx('education') },
    { value: "healthcare", label: tx('healthcare') },
    { value: "construction", label: tx('construction') },
    { value: "manufacturing", label: tx('manufacturing') },
    { value: "retail", label: tx('retail') },
    { value: "transportation", label: tx('transportation') },
    { value: "hospitality", label: tx('hospitality') },
    { value: "other", label: tx('other') },
  ];
  const provinceOptions = [
    { value: "ON", label: tx('ontario') },
    { value: "QC", label: tx('quebec') },
    { value: "BC", label: tx('britishColumbia') },
    { value: "AB", label: tx('alberta') },
    { value: "MB", label: tx('manitoba') },
    { value: "SK", label: tx('saskatchewan') },
    { value: "NS", label: tx('novaScotia') },
    { value: "NB", label: tx('newBrunswick') },
    { value: "PE", label: tx('princeEdwardIsland') },
    { value: "NL", label: tx('newfoundlandAndLabrador') },
    { value: "YT", label: tx('yukon') },
    { value: "NT", label: tx('northwestTerritories') },
    { value: "NU", label: tx('nunavut') },
  ];
  const sharingLevelOptions = [
    { value: "private", label: tx('private') },
    { value: "federation", label: tx('federation') },
    { value: "congress", label: tx('congress') },
    { value: "public", label: tx('public') },
  ];
  const [query, setQuery] = useState(initialQuery);
  const [selectedClauseTypes, setSelectedClauseTypes] = useState<string[]>([]);
  const [selectedSectors, setSelectedSectors] = useState<string[]>([]);
  const [selectedProvinces, setSelectedProvinces] = useState<string[]>([]);
  const [selectedSharingLevels, setSelectedSharingLevels] = useState<string[]>([]);
  const [includeExpired, setIncludeExpired] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(false);

  const debouncedQuery = useDebounce(query, 500);

  // Trigger search when filters change
  useEffect(() => {
    onSearch({
      query: debouncedQuery,
      clauseTypes: selectedClauseTypes,
      sectors: selectedSectors,
      provinces: selectedProvinces,
      sharingLevels: selectedSharingLevels,
      includeExpired,
    });
  }, [
    debouncedQuery,
    selectedClauseTypes,
    selectedSectors,
    selectedProvinces,
    selectedSharingLevels,
    includeExpired,
    onSearch,
  ]);

  const toggleClauseType = (type: string) => {
    setSelectedClauseTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]
    );
  };

  const toggleSector = (sector: string) => {
    setSelectedSectors((prev) =>
      prev.includes(sector) ? prev.filter((s) => s !== sector) : [...prev, sector]
    );
  };

  const toggleProvince = (province: string) => {
    setSelectedProvinces((prev) =>
      prev.includes(province) ? prev.filter((p) => p !== province) : [...prev, province]
    );
  };

  const toggleSharingLevel = (level: string) => {
    setSelectedSharingLevels((prev) =>
      prev.includes(level) ? prev.filter((l) => l !== level) : [...prev, level]
    );
  };

  const clearAllFilters = () => {
    setQuery("");
    setSelectedClauseTypes([]);
    setSelectedSectors([]);
    setSelectedProvinces([]);
    setSelectedSharingLevels([]);
    setIncludeExpired(false);
  };

  const activeFilterCount =
    selectedClauseTypes.length +
    selectedSectors.length +
    selectedProvinces.length +
    selectedSharingLevels.length +
    (includeExpired ? 1 : 0);

  return (
    <div className="space-y-4">
      {/* Search Bar */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label={tx('searchClausesByTitleTextOr')}
            placeholder={tx('searchClausesByTitleTextOr')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-10"
            disabled={isLoading}
          />
        </div>

        <Sheet open={isFilterOpen} onOpenChange={setIsFilterOpen}>
          <SheetTrigger asChild>
            <Button variant="outline" className="relative">
              <Filter className="mr-2 h-4 w-4" />{tx('filters')}{activeFilterCount > 0 && (
                <Badge variant="secondary" className="ml-2">
                  {activeFilterCount}
                </Badge>
              )}
            </Button>
          </SheetTrigger>
          <SheetContent className="w-100 sm:w-135 overflow-y-auto">
            <SheetHeader>
              <SheetTitle>{tx('searchFilters')}</SheetTitle>
              <SheetDescription>{tx('refineYourSearchWithAdvancedFilters')}</SheetDescription>
            </SheetHeader>

            <div className="mt-6 space-y-6">
              {/* Clause Types */}
              <div className="space-y-3">
                <Label className="text-base font-semibold">{tx('clauseTypes')}</Label>
                <div className="space-y-2">
                  {CLAUSE_TYPES.map((type) => (
                    <div key={type} className="flex items-center space-x-2">
                      <Checkbox
                        id={`type-${type}`}
                        checked={selectedClauseTypes.includes(type)}
                        onCheckedChange={() => toggleClauseType(type)}
                      />
                      <label
                        htmlFor={`type-${type}`}
                        className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
                      >
                        {code('clauseType', type)}
                      </label>
                    </div>
                  ))}
                </div>
              </div>

              {/* Sectors */}
              <div className="space-y-3">
                <Label className="text-base font-semibold">{tx('sectors')}</Label>
                <div className="space-y-2">
                  {sectorOptions.map((sector) => (
                    <div key={sector.value} className="flex items-center space-x-2">
                      <Checkbox
                        id={`sector-${sector.value}`}
                        checked={selectedSectors.includes(sector.value)}
                        onCheckedChange={() => toggleSector(sector.value)}
                      />
                      <label
                        htmlFor={`sector-${sector.value}`}
                        className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
                      >
                        {sector.label}
                      </label>
                    </div>
                  ))}
                </div>
              </div>

              {/* Provinces */}
              <div className="space-y-3">
                <Label className="text-base font-semibold">{tx('provincesTerritories')}</Label>
                <div className="grid grid-cols-2 gap-2">
                  {provinceOptions.map((province) => (
                    <div key={province.value} className="flex items-center space-x-2">
                      <Checkbox
                        id={`province-${province.value}`}
                        checked={selectedProvinces.includes(province.value)}
                        onCheckedChange={() => toggleProvince(province.value)}
                      />
                      <label
                        htmlFor={`province-${province.value}`}
                        className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
                      >
                        {province.label}
                      </label>
                    </div>
                  ))}
                </div>
              </div>

              {/* Sharing Levels */}
              <div className="space-y-3">
                <Label className="text-base font-semibold">{tx('sharingLevel')}</Label>
                <div className="space-y-2">
                  {sharingLevelOptions.map((level) => (
                    <div key={level.value} className="flex items-center space-x-2">
                      <Checkbox
                        id={`level-${level.value}`}
                        checked={selectedSharingLevels.includes(level.value)}
                        onCheckedChange={() => toggleSharingLevel(level.value)}
                      />
                      <label
                        htmlFor={`level-${level.value}`}
                        className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
                      >
                        {level.label}
                      </label>
                    </div>
                  ))}
                </div>
              </div>

              {/* Include Expired */}
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="include-expired"
                  checked={includeExpired}
                  onCheckedChange={(checked) => setIncludeExpired(checked as boolean)}
                />
                <label
                  htmlFor="include-expired"
                  className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
                >{tx('includeExpiredClauses')}</label>
              </div>

              {/* Actions */}
              <div className="flex gap-2 pt-4">
                <Button
                  variant="outline"
                  onClick={clearAllFilters}
                  className="flex-1"
                >{tx('clearAll')}</Button>
                <Button
                  onClick={() => setIsFilterOpen(false)}
                  className="flex-1"
                >{tx('applyFilters')}</Button>
              </div>
            </div>
          </SheetContent>
        </Sheet>

        {activeFilterCount > 0 && (
          <Button
            variant="ghost"
            size="icon"
            onClick={clearAllFilters}
            title={tx('clearAllFilters')}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      {/* Active Filters Display */}
      {activeFilterCount > 0 && (
        <div className="flex flex-wrap gap-2">
          {selectedClauseTypes.map((type) => (
            <Badge key={type} variant="secondary" className="gap-1">
              {code('clauseType', type)}
              <X
                className="h-3 w-3 cursor-pointer"
                onClick={() => toggleClauseType(type)}
              />
            </Badge>
          ))}
          {selectedSectors.map((sector) => (
            <Badge key={sector} variant="secondary" className="gap-1">
              {sectorOptions.find((s) => s.value === sector)?.label}
              <X
                className="h-3 w-3 cursor-pointer"
                onClick={() => toggleSector(sector)}
              />
            </Badge>
          ))}
          {selectedProvinces.map((province) => (
            <Badge key={province} variant="secondary" className="gap-1">
              {provinceOptions.find((p) => p.value === province)?.label}
              <X
                className="h-3 w-3 cursor-pointer"
                onClick={() => toggleProvince(province)}
              />
            </Badge>
          ))}
          {selectedSharingLevels.map((level) => (
            <Badge key={level} variant="secondary" className="gap-1">
              {sharingLevelOptions.find((l) => l.value === level)?.label}
              <X
                className="h-3 w-3 cursor-pointer"
                onClick={() => toggleSharingLevel(level)}
              />
            </Badge>
          ))}
          {includeExpired && (
            <Badge variant="secondary" className="gap-1">{tx('includeExpired')}<X
                className="h-3 w-3 cursor-pointer"
                onClick={() => setIncludeExpired(false)}
              />
            </Badge>
          )}
        </div>
      )}
    </div>
  );
}

